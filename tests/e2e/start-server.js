import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const server = spawn(process.execPath, [path.resolve('..', '..', 'server/src/index.js')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: '3001',
    AUTO_SIMULATE: 'true',
    SIM_INTERVAL_MS: '10000',
    DEMO_OVERS: '2',
    ADMIN_EMAIL: 'admin@krikbuzz.live',
    ADMIN_PASSWORD: 'e2e-fixed-admin-password',
    JWT_SECRET: 'e2e-jwt-secret-0123456789abcdef0123456789abcdef',
    GEMINI_API_KEY: '',
    GROQ_API_KEY: '',
    OPENROUTER_API_KEY: '',
    OPENAI_API_KEY: '',
    DB_PATH: path.join(tmpdir(), `krikbuzz-e2e-${process.pid}.sqlite`),
  },
});
const stop = () => server.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));
