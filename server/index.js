import { app } from './app.js';
const port = Number(process.env.API_PORT || 3021), host = process.env.LISTEN_HOST || '127.0.0.1';
app.listen(port, host, () => console.log(`Asset Request API http://${host}:${port}`));
