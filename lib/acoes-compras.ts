'use server';

import { revalidatePath } from 'next/cache';
import type { Resultado } from './acoes';
import { usuarioAtual } from './auth';
import { VALOR_MAXIMO_COMPRA, ehDocumento } from './config';
import { salvarAnexo, lerArquivo } from './anexos';
import { RegraNegocio, query, transacao, umaVez } from './db';
import { brl, diaDe, ehDia, parseMoeda } from './formato';
import { motivo } from './servicos';

/* Ações da tela Compras: lançar nota/boleto, marcar como pago e cancelar. */

const SEM_SESSAO: Resultado = { ok: false, msg: 'Sua sessão terminou. Entre de novo.', cor: 'red', destino: '/entrar' };
const falha = (msg: string): Resultado => ({ ok: false, msg, cor: 'red' });
const sucesso = (msg: string, cor: Resultado['cor'] = 'green'): Resultado => {
    // a lista e a tela de detalhes de cada compra
    revalidatePath('/compras', 'layout');
    return { ok: true, msg, cor };
};

function texto(fd: FormData, campo: string): string {
    const v = fd.get(campo);
    return typeof v === 'string' ? v.trim() : '';
}
const tamanho = (s: string) => Array.from(s).length;
const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);

export async function lancarCompra(fd: FormData): Promise<Resultado> {
    const eu = await usuarioAtual();
    if (!eu) return SEM_SESSAO;
    const hoje = diaDe(new Date());
    const c = {
        documento: texto(fd, 'documento'),
        fornecedor: texto(fd, 'fornecedor'),
        numero: texto(fd, 'numero'),
        descricao: texto(fd, 'descricao'),
        valorDigitado: texto(fd, 'valor'),
        valor: parseMoeda(fd.get('valor')),
        emissao: texto(fd, 'emissao'),
        vencimento: texto(fd, 'vencimento') || null,
        pago: texto(fd, 'pago') === 'sim',
        pago_em: texto(fd, 'pago_em'),
    };

    if (!ehDocumento(c.documento)) return falha('Escolha o tipo: nota fiscal, boleto ou outro.');
    if (c.fornecedor === '') return falha('Digite o fornecedor (de quem comprou).');
    if (tamanho(c.fornecedor) > 120) return falha('Fornecedor muito longo (máx. 120).');
    if (tamanho(c.numero) > 60) return falha('Número muito longo (máx. 60).');
    if (tamanho(c.descricao) > 200) return falha('Descrição muito longa (máx. 200).');
    if (c.valorDigitado === '') return falha('Digite o valor.');
    if (c.valor === null) return falha('Valor inválido.');
    if (c.valor <= 0) return falha('O valor precisa ser maior que zero.');
    if (c.valor >= VALOR_MAXIMO_COMPRA) return falha('Valor alto demais.');
    if (!ehDia(c.emissao)) return falha('Data da compra inválida.');
    if (c.emissao > hoje) return falha('A data da compra não pode ser no futuro.');
    if (c.vencimento !== null && !ehDia(c.vencimento)) return falha('Vencimento inválido.');
    if (c.documento === 'boleto' && !c.pago && c.vencimento === null) return falha('Informe o vencimento do boleto.');
    if (c.pago && !ehDia(c.pago_em)) return falha('Data do pagamento inválida.');
    if (c.pago && c.pago_em > hoje) return falha('A data do pagamento não pode ser no futuro.');

    const arquivo = await arquivoDo(fd);
    if (typeof arquivo === 'string') return falha(arquivo);

    const feito = await umaVez(fd.get('operacao'), async (db) => {
        const r = await db.query<{ id: number }>(
            `INSERT INTO compras (documento, fornecedor, numero, descricao, valor, emissao, vencimento, pago_em, usuario_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
            [c.documento, c.fornecedor, c.numero, c.descricao, c.valor, c.emissao, c.vencimento, c.pago ? c.pago_em : null, eu.id],
        );
        // se o envio do arquivo falhar, a compra também não é gravada (mesma transação)
        if (arquivo) {
            const caminho = await salvarAnexo(r.rows[0].id, arquivo);
            await db.query('UPDATE compras SET anexo = $2, anexo_tipo = $3 WHERE id = $1', [r.rows[0].id, caminho, arquivo.tipo]);
        }
        return true;
    });
    if (feito === null) return sucesso('Essa compra já tinha sido lançada', 'amber');
    return sucesso(`Compra lançada · ${brl(c.valor)}${arquivo ? ' · com anexo' : ''}`);
}

/** Arquivo do campo "anexo": null sem arquivo, ou a mensagem de erro (texto). */
async function arquivoDo(fd: FormData) {
    try {
        return await lerArquivo(fd.get('anexo'));
    } catch (e) {
        if (e instanceof RegraNegocio) return e.message;
        throw e;
    }
}

/** Anexa a foto/PDF numa compra que ainda não tem. */
export async function anexarCompra(compraId: number, fd: FormData): Promise<Resultado> {
    if (!(await usuarioAtual())) return SEM_SESSAO;
    const arquivo = await arquivoDo(fd);
    if (typeof arquivo === 'string') return falha(arquivo);
    if (!arquivo) return falha('Escolha a foto ou o PDF.');
    const ok = await transacao(async (db) => {
        const r = await db.query('SELECT 1 FROM compras WHERE id = $1 AND anexo IS NULL AND cancelada_em IS NULL FOR UPDATE', [id(compraId)]);
        if (r.rowCount === 0) return false;
        const caminho = await salvarAnexo(id(compraId), arquivo);
        await db.query('UPDATE compras SET anexo = $2, anexo_tipo = $3, updated_at = now() WHERE id = $1', [id(compraId), caminho, arquivo.tipo]);
        return true;
    });
    return ok ? sucesso('Anexo guardado') : falha('Essa compra já tem anexo ou foi cancelada. Recarregue a tela.');
}

/** Marca uma compra em aberto como paga no dia informado. */
export async function pagarCompra(compraId: number, fd: FormData): Promise<Resultado> {
    if (!(await usuarioAtual())) return SEM_SESSAO;
    const dia = texto(fd, 'pago_em');
    if (!ehDia(dia)) return falha('Data do pagamento inválida.');
    if (dia > diaDe(new Date())) return falha('A data do pagamento não pode ser no futuro.');
    const r = await query(
        'UPDATE compras SET pago_em = $2, updated_at = now() WHERE id = $1 AND pago_em IS NULL AND cancelada_em IS NULL RETURNING id',
        [id(compraId), dia],
    );
    return r.length ? sucesso('Marcado como pago') : falha('Essa compra não está mais em aberto. Recarregue a tela.');
}

/** Volta uma compra paga para "a pagar" (marcada como paga por engano). */
export async function desfazerPagamentoCompra(compraId: number): Promise<Resultado> {
    if (!(await usuarioAtual())) return SEM_SESSAO;
    const r = await query(
        'UPDATE compras SET pago_em = NULL, updated_at = now() WHERE id = $1 AND pago_em IS NOT NULL AND cancelada_em IS NULL RETURNING id',
        [id(compraId)],
    );
    return r.length ? sucesso('Voltou para "a pagar"', 'amber') : falha('Essa compra não está paga. Recarregue a tela.');
}

/** Cancela uma compra lançada errada; ela continua listada, riscada. */
export async function cancelarCompra(compraId: number, fd: FormData): Promise<Resultado> {
    const eu = await usuarioAtual();
    if (!eu) return SEM_SESSAO;
    const r = await query(
        `UPDATE compras SET cancelada_em = now(), motivo_cancelamento = $2, cancelada_por = $3, updated_at = now()
         WHERE id = $1 AND cancelada_em IS NULL RETURNING id`,
        [id(compraId), motivo(fd.get('motivo')), eu.id],
    );
    return r.length ? sucesso('Compra cancelada', 'amber') : falha('Essa compra já estava cancelada.');
}
