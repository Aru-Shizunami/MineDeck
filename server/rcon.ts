import net from 'node:net';

const SERVERDATA_AUTH = 3;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_EXECCOMMAND = 2;
const MAX_PACKET_SIZE = 1024 * 64;

function encodePacket(id: number, type: number, body: string): Buffer {
  const bodyBuf = Buffer.from(body, 'utf8');
  const len = 4 + 4 + bodyBuf.length + 2;
  const buf = Buffer.alloc(4 + len);
  buf.writeInt32LE(len, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  bodyBuf.copy(buf, 12);
  buf.writeInt16LE(0, 12 + bodyBuf.length);
  return buf;
}

export interface RconOptions {
  host: string;
  port: number;
  password: string;
  timeoutMs?: number;
}

export async function sendRconCommand(options: RconOptions, command: string): Promise<string> {
  const { host, port, password, timeoutMs = 4500 } = options;

  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Konfigurasi host atau port RCON tidak valid.');
  }

  return new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let buffer = Buffer.alloc(0);
    let authed = false;
    let settled = false;
    const authId = 101;
    const cmdId = 102;

    const timer = setTimeout(() => {
      finish(new Error('Koneksi RCON melebihi batas waktu.'));
    }, timeoutMs);

    function finish(err?: Error, result?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(result ?? '');
    }

    socket.on('error', (err) => {
      finish(new Error(`Gagal terhubung ke RCON: ${err.message}`));
    });

    socket.on('close', () => {
      if (!settled) {
        finish(new Error('Koneksi RCON terputus sebelum balasan diterima.'));
      }
    });

    socket.on('connect', () => {
      socket.write(encodePacket(authId, SERVERDATA_AUTH, password));
    });

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const packetLen = buffer.readInt32LE(0);
        if (packetLen < 10 || packetLen > MAX_PACKET_SIZE) {
          finish(new Error('Ukuran paket RCON tidak valid.'));
          return;
        }
        if (buffer.length < 4 + packetLen) break;

        const id = buffer.readInt32LE(4);
        const type = buffer.readInt32LE(8);
        const body = buffer.subarray(12, 4 + packetLen - 2).toString('utf8');
        buffer = buffer.subarray(4 + packetLen);

        if (!authed && (type === SERVERDATA_AUTH_RESPONSE || id === -1 || id === authId)) {
          if (id === -1) {
            finish(new Error('Autentikasi RCON gagal. Periksa kata sandi RCON di server.properties.'));
            return;
          }
          if (id === authId) {
            authed = true;
            socket.write(encodePacket(cmdId, SERVERDATA_EXECCOMMAND, command));
          }
        } else if (authed && id === cmdId) {
          finish(undefined, body);
          return;
        }
      }
    });
  });
}
