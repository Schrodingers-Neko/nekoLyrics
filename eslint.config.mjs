import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        ignores: [
            "node_modules/**",
            "windows-bridge-src/**",
            "res/**",
            "dist/**",
            "release/**",
            "build/**",
            "log/**",
            "plugin/log/**",
            "plugin/bin/**",
            "plugin/build/**"
        ]
    },
    {
        files: ["src/plugin/**/*.ts", "src/shared/**/*.ts", "tests/**/*.ts", "scripts/**/*.mjs"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.node
            }
        },
        rules: {
            "indent": ["error", 4, { "SwitchCase": 1 }],
            "quotes": ["error", "double"],
            "semi": ["error", "always"],
            "eqeqeq": ["error", "always"],
            "@typescript-eslint/no-unused-vars": ["error", { "argsIgnorePattern": "^_", "caughtErrorsIgnorePattern": "^_" }]
        }
    },
    {
        files: ["src/pi/**/*.ts"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.browser
            }
        },
        rules: {
            "indent": ["error", 4, { "SwitchCase": 1 }],
            "quotes": ["error", "double"],
            "semi": ["error", "always"],
            "eqeqeq": ["error", "always"],
            "@typescript-eslint/no-unused-vars": ["error", { "argsIgnorePattern": "^_", "caughtErrorsIgnorePattern": "^_" }]
        }
    }
);
