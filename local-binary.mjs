import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const version='8.0.12'
const downloadDir=fileURLToPath(new URL('./.mongo-bin/',import.meta.url))
const local=join(downloadDir,'mongod-x64-win32-'+version+'.exe')
export const binary={version,downloadDir,...(process.platform==='win32'&&existsSync(local)?{systemBinary:local}:{})}
