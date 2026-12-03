import { parentPort, workerData } from 'node:worker_threads'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'

const { body, limit } = workerData as { body: Uint8Array; limit: number }
const bytes = brotliDecompressSync(body, { maxOutputLength: limit })
parentPort?.postMessage(brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 10 } }))
