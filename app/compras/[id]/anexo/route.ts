import type { NextRequest } from 'next/server';
import { lerAnexo } from '@/lib/anexos';
import { usuarioAtual } from '@/lib/auth';
import { um } from '@/lib/db';

/** Mostra a foto/PDF da nota ou boleto. Só para quem está logado. */
export async function GET(_req: NextRequest, ctx: RouteContext<'/compras/[id]/anexo'>) {
    if (!(await usuarioAtual())) return new Response('Entre na Caderneta para ver o anexo.', { status: 401 });
    const id = Number((await ctx.params).id);
    if (!Number.isSafeInteger(id) || id <= 0) return new Response('Não encontrado.', { status: 404 });

    const c = await um<{ anexo: string | null; anexo_tipo: string | null }>('SELECT anexo, anexo_tipo FROM compras WHERE id = $1', [id]);
    if (!c?.anexo || !c.anexo_tipo) return new Response('Essa compra não tem anexo.', { status: 404 });
    const conteudo = await lerAnexo(c.anexo);
    if (!conteudo) return new Response('Anexo não encontrado.', { status: 404 });

    const ext = c.anexo.slice(c.anexo.lastIndexOf('.'));
    return new Response(conteudo, {
        headers: {
            'Content-Type': c.anexo_tipo,
            'Content-Disposition': `inline; filename="compra-${id}${ext}"`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    });
}
