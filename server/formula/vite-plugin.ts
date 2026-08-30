import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { ConfigurableFormulaVisionAdapter, parateraStartupMessage } from './adapters.ts'
import { handleFormulaRecognitionRequest, handleParateraConfigStatusRequest, handleParateraConnectionTestRequest } from './api.ts'
import { FormulaRecognitionService } from './service.ts'

async function toWebRequest(request: IncomingMessage): Promise<Request> {
  const host = request.headers.host || 'localhost'
  const headers = new Headers()
  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) value.forEach((item) => headers.append(key, item))
    else if (value !== undefined) headers.set(key, value)
  }
  return new Request(`http://${host}${request.url || '/'}`, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : Readable.toWeb(request) as ReadableStream,
    duplex: 'half',
  } as RequestInit)
}

async function writeResponse(response: Response, target: ServerResponse): Promise<void> {
  target.statusCode = response.status
  response.headers.forEach((value, key) => target.setHeader(key, value))
  target.end(Buffer.from(await response.arrayBuffer()))
}

export function formulaRecognitionApiPlugin(options: { env?: NodeJS.ProcessEnv } = {}): Plugin {
  const env = options.env ?? process.env
  const adapter = new ConfigurableFormulaVisionAdapter(env)
  const service = new FormulaRecognitionService(adapter)
  return {
    name: 'eqword-formula-recognition-api',
    configureServer(server) {
      server.config.logger.info(parateraStartupMessage(env))
      const recognitionHandler = async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
        if (request.method !== 'POST') { next(); return }
        await writeResponse(await handleFormulaRecognitionRequest(await toWebRequest(request), service), response)
      }
      server.middlewares.use('/api/formulas/recognize', recognitionHandler)
      server.middlewares.use('/api/v1/formulas/recognize', recognitionHandler)
      server.middlewares.use('/api/provider/paratera/test', async (request, response, next) => {
        if (request.method !== 'POST') { next(); return }
        await writeResponse(await handleParateraConnectionTestRequest(await toWebRequest(request), adapter), response)
      })
      server.middlewares.use('/api/provider/paratera/config', async (request, response, next) => {
        if (request.method !== 'GET') { next(); return }
        await writeResponse(handleParateraConfigStatusRequest(env), response)
      })
    },
  }
}
