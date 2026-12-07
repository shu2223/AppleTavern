import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rspack from '@rspack/core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createRspackConfigs(mode = 'production') {
  const development = mode === 'development';

  return [
    {
      name: 'apple-tavern-ios',
      mode,
      bail: mode === 'production',
      target: ['web', 'es2020'],
      entry: {
        app: './app/main.tsx',
      },
      output: {
        filename: 'dist/[name].bundle.js',
        cssFilename: 'dist/[name].bundle.css',
        publicPath: '/',
        path: path.resolve(__dirname, 'app-dist'),
        clean: true,
      },
      resolve: {
        extensions: ['.tsx', '.ts', '.js', '.css'],
      },
      experiments: {
        css: true,
      },
      module: {
        rules: [
          {
            test: /\.tsx?$/,
            exclude: /node_modules/,
            type: 'javascript/auto',
            use: {
              loader: 'builtin:swc-loader',
              options: {
                detectSyntax: 'auto',
                jsc: {
                  transform: {
                    react: {
                      development,
                      runtime: 'automatic',
                    },
                  },
                },
              },
            },
          },
          {
            test: /\.css$/,
            type: 'css',
          },
        ],
      },
      plugins: [
        new rspack.HtmlRspackPlugin({
          template: path.resolve(__dirname, 'app/index.html'),
          filename: 'index.html',
          inject: 'body',
        }),
      ],
    },
  ];
}

export default (_env, argv = {}) => createRspackConfigs(argv.mode ?? 'production');
