#!/usr/bin/env node
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const mainModule = join(__dirname, '..', 'index.js');

import(mainModule).catch(err => {
    console.error('Failed to load GreenLoader:', err.message);
    process.exit(1);
});