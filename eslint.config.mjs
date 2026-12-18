// SPDX-License-Identifier: GPL-2.0-or-later
import js from '@eslint/js';

export default [
    js.configs.recommended,
    {
        languageOptions: {
            globals: {
                global: 'readonly', console: 'readonly', log: 'readonly',
                print: 'readonly', printerr: 'readonly',
                TextEncoder: 'readonly', TextDecoder: 'readonly', URL: 'readonly',
            },
        },
        rules: {
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
            'no-use-before-define': ['error', { functions: false }],
            'no-self-compare': 'error',
            'no-promise-executor-return': 'error',
        },
    },
];
