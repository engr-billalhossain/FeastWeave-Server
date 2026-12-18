# FeastWeave Server

The Express 5 and TypeScript API for [FeastWeave](https://github.com/engr-billalhossain/FeastWeave-Client). This first module checks whether the API can serve HTTP requests. It runs without a database or provider credentials.

## Local development

Use Node.js 22.18 or later and npm. From this repository, run

```sh
npm ci
npm run dev
```

Open [the health endpoint](http://localhost:5000/api/v1/health) or run `curl http://localhost:5000/health`. Both paths return HTTP 200 with the following JSON and an `X-Request-Id` header.

```json
{ "data": { "status": "ok" } }
```

### Configuration

To override the local defaults, set the variables below in `.env` at the server repository root. Git ignores this local file. Process variables take precedence. The server validates settings before opening the port.

| Variable        | Default                 | Accepted values                                                            |
| --------------- | ----------------------- | -------------------------------------------------------------------------- |
| `NODE_ENV`      | `development`           | `development`, `test`, `production`                                        |
| `PORT`          | `5000`                  | Integer from 1 to 65535                                                    |
| `CLIENT_ORIGIN` | `http://localhost:3000` | Exact HTTP or HTTPS origin of the client, without a path or trailing slash |

Credentialed CORS allows the configured origin. If you change the API port, update `NEXT_PUBLIC_API_URL` in the client and restart it.

## Commands

| Command                                   | Purpose                                                   |
| ----------------------------------------- | --------------------------------------------------------- |
| `npm run dev`                             | Run the API with file watching                            |
| `npm run build`                           | Compile the server to `dist/`                             |
| `npm start`                               | Run the compiled server after a build                     |
| `npm test`                                | Run HTTP and configuration tests on temporary local ports |
| `npm run typecheck`                       | Check the application and tests                           |
| `npm run lint`                            | Run ESLint                                                |
| `npm run format` / `npm run format:check` | Apply or check Prettier formatting                        |

## Adding a module

Place each feature router under `src/modules/<feature>/` and mount it in `src/app.ts` before the fallback handlers. Keep HTTP adaptation separate from business rules as modules grow. `src/server.ts` loads the environment and starts the listener.

The JSON parser limits bodies to 100 KiB. Middleware in `src/middleware/` logs structured events with Pino. The request ID links the response to its log entry. Only include public messages in `ApiError`. Unknown failures receive a generic 500 response.

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route not found.",
    "requestId": "example-id"
  }
}
```
