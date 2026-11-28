import fs from 'node:fs';
import {build} from 'electron-builder';
import {windowsPackageConfig} from './windows-package-config.mjs';
const config=windowsPackageConfig(process.cwd(),JSON.parse(fs.readFileSync('package.json','utf8')).build);
config.electronDist = 'node_modules/electron/dist';
await build({config,publish:'never'});
