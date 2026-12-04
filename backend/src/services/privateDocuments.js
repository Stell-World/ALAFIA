import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import net from 'node:net';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../private-documents');
const MAGIC = Buffer.from('ALAFIA1');

function getKey() {
  const value = process.env.DOCUMENT_ENCRYPTION_KEY || '';
  if (!/^[a-f\d]{64}$/i.test(value)) {
    const error = new Error('DOCUMENT_ENCRYPTION_KEY doit contenir 64 caractères hexadécimaux.');
    error.code = 'DOCUMENT_STORAGE_NOT_CONFIGURED';
    throw error;
  }
  return Buffer.from(value, 'hex');
}

function getDirectory() {
  return path.resolve(process.env.PRIVATE_DOCUMENTS_DIR || defaultDirectory);
}

export async function storeEncryptedDocument(storageKey, plaintext) {
  const key = getKey();
  const directory = getDirectory();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(storageKey));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${storageKey}.enc`), Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]), { flag: 'wx', mode: 0o600 });
}

export async function readEncryptedDocument(storageKey) {
  const key = getKey();
  const bytes = await readFile(path.join(getDirectory(), `${storageKey}.enc`));
  if (bytes.length < MAGIC.length + 28 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Fichier privé illisible.');
  }
  const ivStart = MAGIC.length;
  const iv = bytes.subarray(ivStart, ivStart + 12);
  const tag = bytes.subarray(ivStart + 12, ivStart + 28);
  const ciphertext = bytes.subarray(ivStart + 28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(storageKey));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export async function deleteEncryptedDocument(storageKey) {
  await unlink(path.join(getDirectory(), `${storageKey}.enc`)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export async function scanDocument(buffer) {
  const host = process.env.CLAMAV_HOST;
  if (!host) {
    if (process.env.NODE_ENV === 'production') {
      const error = new Error('Scanner antivirus non configuré.');
      error.code = 'DOCUMENT_SCAN_UNAVAILABLE';
      throw error;
    }
    return 'NOT_SCANNED';
  }
  const port = Number.parseInt(process.env.CLAMAV_PORT || '3310', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('CLAMAV_PORT invalide.');
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let response = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      error.code ||= 'DOCUMENT_SCAN_UNAVAILABLE';
      reject(error);
    };
    socket.setTimeout(8000, () => fail(Object.assign(new Error('Délai du scanner antivirus dépassé.'), { code: 'DOCUMENT_SCAN_UNAVAILABLE' })));
    socket.on('error', (error) => fail(Object.assign(new Error('Scanner antivirus inaccessible.'), { code: 'DOCUMENT_SCAN_UNAVAILABLE', cause: error })));
    socket.on('data', (data) => {
      response += data.toString('utf8');
      if (!response.includes('\n') && !response.includes('\0')) return;
      if (settled) return;
      settled = true;
      socket.end();
      if (response.includes(' OK')) return resolve('CLEAN');
      if (response.includes(' FOUND')) return reject(Object.assign(new Error('Le fichier a été bloqué par le scanner antivirus.'), { code: 'DOCUMENT_INFECTED' }));
      return reject(Object.assign(new Error('Réponse antivirus invalide.'), { code: 'DOCUMENT_SCAN_UNAVAILABLE' }));
    });
    socket.on('connect', () => {
      socket.write(Buffer.from('zINSTREAM\0'));
      for (let offset = 0; offset < buffer.length; offset += 64 * 1024) {
        const chunk = buffer.subarray(offset, Math.min(offset + 64 * 1024, buffer.length));
        const size = Buffer.alloc(4);
        size.writeUInt32BE(chunk.length);
        socket.write(size);
        socket.write(chunk);
      }
      socket.end(Buffer.alloc(4));
    });
  });
}

export function isDocumentStorageAvailable() {
  if (process.env.NODE_ENV === 'production'
    && (process.env.PRIVATE_DOCUMENTS_PERSISTENT !== 'true' || !process.env.PRIVATE_DOCUMENTS_DIR || !process.env.CLAMAV_HOST)) return false;
  try {
    getKey();
    return true;
  } catch {
    return false;
  }
}
