import http from 'node:http';
import { spawn } from 'node:child_process';
const port = Number(process.env.PRINT_AGENT_PORT ?? 4312);
const printer = process.env.PRINTER_NAME;

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' };
const send = (res, status, body) => { res.writeHead(status, headers); res.end(JSON.stringify(body)); };

const printText = (text) => new Promise((resolve, reject) => {
  const args = [];
  if (printer) args.push('-d', printer);
  args.push('-o', 'raw');
  const child = spawn('lp', args);
  let output = '';
  let error = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { error += chunk; });
  child.on('error', reject);
  child.on('close', (code) => code === 0 ? resolve(output.trim()) : reject(new Error(error || `lp exited with code ${code}`)));
  child.stdin.end(text);
});

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method !== 'POST' || req.url !== '/print') return send(res, 404, { error: 'Not found' });
  let body = '';
  req.on('data', (chunk) => { body += chunk; if (body.length > 50_000) req.destroy(); });
  req.on('end', async () => {
    try {
      const payload = JSON.parse(body);
      if (typeof payload.text !== 'string' || !payload.text.trim()) return send(res, 400, { error: 'text is required' });
      const job = await printText(payload.text);
      return send(res, 200, { ok: true, job });
    } catch (error) {
      return send(res, 500, { error: error.message });
    }
  });
});

server.listen(port, '127.0.0.1', () => console.log(`Craft&More print agent listening on http://127.0.0.1:${port}`));
