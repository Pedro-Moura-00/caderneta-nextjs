import 'server-only';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { get, put } from '@vercel/blob';
import { ANEXO_MAX_MB } from './config';
import { RegraNegocio } from './db';

/*
 * Fotos e PDFs das notas/boletos.
 * Na Vercel ficam num Blob store PRIVADO (só saem pela rota /compras/[id]/anexo, que exige login).
 * Sem Blob configurado (computador local, notebook com Docker) ficam na pasta ./anexos.
 */

const usaBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const PASTA_LOCAL = path.join(process.cwd(), 'anexos');

/** Tipos aceitos, reconhecidos pelos primeiros bytes do arquivo (não pelo que o navegador diz). */
const TIPOS = [
    { tipo: 'image/jpeg', ext: 'jpg', confere: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { tipo: 'image/png', ext: 'png', confere: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    { tipo: 'image/webp', ext: 'webp', confere: (b: Buffer) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
    { tipo: 'application/pdf', ext: 'pdf', confere: (b: Buffer) => b.toString('latin1', 0, 5) === '%PDF-' },
] as const;

/** Lê o arquivo do formulário; null quando não veio nenhum. Recusa tipo ou tamanho inválido. */
export async function lerArquivo(v: FormDataEntryValue | null): Promise<{ bytes: Buffer; tipo: string; ext: string } | null> {
    if (!v || typeof v === 'string' || v.size === 0) return null;
    if (v.size > ANEXO_MAX_MB * 1024 * 1024) throw new RegraNegocio(`Arquivo grande demais (máx. ${ANEXO_MAX_MB} MB).`);
    const bytes = Buffer.from(await v.arrayBuffer());
    const t = TIPOS.find((x) => x.confere(bytes));
    if (!t) throw new RegraNegocio('Envie uma foto (JPG, PNG ou WEBP) ou um PDF.');
    return { bytes, tipo: t.tipo, ext: t.ext };
}

/** Guarda o arquivo e devolve o caminho a gravar no banco. */
export async function salvarAnexo(compraId: number, a: { bytes: Buffer; tipo: string; ext: string }): Promise<string> {
    const caminho = `compras/${compraId}-${randomBytes(8).toString('hex')}.${a.ext}`;
    if (usaBlob()) {
        await put(caminho, a.bytes, { access: 'private', contentType: a.tipo, addRandomSuffix: false });
    } else {
        const destino = path.join(PASTA_LOCAL, caminho);
        await mkdir(path.dirname(destino), { recursive: true });
        await writeFile(destino, a.bytes);
    }
    return caminho;
}

/** Conteúdo do anexo, ou null se não existir mais. */
export async function lerAnexo(caminho: string): Promise<ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null> {
    // só caminhos gerados por salvarAnexo (nunca sai da pasta)
    if (!/^compras\/\d+-[a-f0-9]{16}\.(jpg|png|webp|pdf)$/.test(caminho)) return null;
    if (usaBlob()) {
        const r = await get(caminho, { access: 'private' });
        return r?.statusCode === 200 ? r.stream : null;
    }
    try {
        return new Uint8Array(await readFile(path.join(PASTA_LOCAL, caminho)));
    } catch {
        return null;
    }
}
