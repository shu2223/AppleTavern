import assert from 'node:assert/strict';
import test from 'node:test';

import { getSillyTavernLocale } from '../src/tauri/main/adapters/st/sillytavern-i18n.js';
import { jsonResponse } from '../src/tauri/main/http-utils.js';
import { createRouteRegistry } from '../src/tauri/main/router.js';
import { registerProviderRoutes } from '../src/tauri/main/routes/provider-routes.js';
import { registerSettingsRoutes } from '../src/tauri/main/routes/settings-routes.js';

const SECRET_BACKED_METADATA = [
    'get_openrouter_credits',
    'get_nanogpt_credits',
];

test('provider credential mutations invalidate only secret-backed metadata', async () => {
    const router = createRouteRegistry();
    const invalidations = [];
    registerSettingsRoutes(router, {
        safeInvoke: async () => 'secret-id',
        invalidateInvokeAll: command => invalidations.push(command),
    }, { jsonResponse });

    for (const request of [
        {
            path: '/api/secrets/write',
            body: { key: 'api_key_openrouter', value: 'new-key' },
        },
        {
            path: '/api/secrets/delete',
            body: { key: 'api_key_nanogpt', id: 'secret-id' },
        },
        {
            path: '/api/secrets/rotate',
            body: { key: 'api_key_openrouter', id: 'secret-id' },
        },
    ]) {
        invalidations.length = 0;
        assert.equal((await router.handle({ method: 'POST', ...request })).status, 200);
        assert.deepEqual(invalidations, SECRET_BACKED_METADATA);
    }

    invalidations.length = 0;
    assert.equal((await router.handle({
        method: 'POST',
        path: '/api/secrets/write',
        body: { key: 'api_key_openai', value: 'new-key' },
    })).status, 200);
    assert.deepEqual(invalidations, []);
});

test('model provider routes answer in the upstream shapes and keep failures visible', async () => {
    const calls = [];
    const router = createRouteRegistry();
    registerProviderRoutes(router, {
        safeInvoke: async (command, args) => {
            calls.push({ command, args });
            return command === 'get_nanogpt_model_providers'
                ? { supportsProviderSelection: true, providers: [] }
                : [{ id: 'DeepInfra', label: 'DeepInfra' }];
        },
    }, { jsonResponse });

    const nanoGpt = await router.handle({
        method: 'POST',
        path: '/api/nanogpt/models/providers',
        body: { model: 'model-id' },
    });
    assert.deepEqual(await nanoGpt.json(), { supportsProviderSelection: true, providers: [] });
    assert.deepEqual(calls, [{
        command: 'get_nanogpt_model_providers',
        args: { dto: { model: 'model-id' } },
    }]);

    const openRouter = await router.handle({
        method: 'POST',
        path: '/api/openrouter/models/providers',
        body: { model: 'author/model' },
    });
    assert.deepEqual(await openRouter.json(), ['DeepInfra']);

    const failingRouter = createRouteRegistry();
    registerProviderRoutes(failingRouter, {
        safeInvoke: async () => {
            throw new Error('provider unavailable');
        },
    }, { jsonResponse });
    await assert.rejects(
        failingRouter.handle({
            method: 'POST',
            path: '/api/nanogpt/models/providers',
            body: { model: 'model-id' },
        }),
        /provider unavailable/,
    );
});
