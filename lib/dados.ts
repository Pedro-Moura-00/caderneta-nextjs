import 'server-only';
import { FORMAS, type Forma } from './config';
import { query, um } from './db';

/* Consultas das telas. Valores numeric do Postgres chegam como texto: convertidos aqui. */

export type Categoria = { id: number; nome: string; cor: string };
export type Produto = { id: number; nome: string; preco: number; categoria_id: number | null };
export type Cliente = {
    id: number;
    nome: string;
    sobrenome: string;
    telefone: string;
    endereco: string | null;
    telefone2: string | null;
    aniversario: string | null;
    saldo: number;
    arquivado_em: Date | null;
};

export const FILTROS = ['devendo', 'todos', 'arquivados'] as const;
export type Filtro = (typeof FILTROS)[number];

const colsCliente = 'id, nome, sobrenome, telefone, endereco, telefone2, aniversario, saldo::float8 AS saldo, arquivado_em';

export async function categorias(): Promise<Categoria[]> {
    return query<Categoria>('SELECT id, nome, cor FROM categorias ORDER BY nome, id');
}

/** Produtos ordenados por categoria e nome. */
export async function produtos(): Promise<Produto[]> {
    return query<Produto>('SELECT id, nome, preco::float8 AS preco, categoria_id FROM produtos ORDER BY categoria_id NULLS LAST, nome, id');
}

export async function cliente(id: number): Promise<Cliente | null> {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return um<Cliente>(`SELECT ${colsCliente} FROM clientes WHERE id = $1`, [id]);
}

/** Escapa curingas do LIKE (o escape padrão do Postgres é a barra invertida). */
function like(s: string): string {
    return '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

/** Lista paginada para a tela inicial. */
export async function listaClientes(filtro: Filtro, busca: string, pagina: number, porPagina: number) {
    const conds: string[] = [filtro === 'arquivados' ? 'arquivado_em IS NOT NULL' : 'arquivado_em IS NULL'];
    const params: unknown[] = [];
    if (filtro === 'devendo') conds.push('saldo > 0.004');

    // cada palavra precisa aparecer no nome, sobrenome ou telefone (sem diferenciar acento/maiúscula)
    for (const palavra of busca.trim().split(/\s+/).filter(Boolean)) {
        params.push(like(palavra));
        let cond = `unaccent(concat_ws(' ', nome, sobrenome, telefone, telefone2)) ILIKE unaccent($${params.length})`;
        const digitos = palavra.replace(/\D/g, '');
        if (digitos.length >= 3) {
            params.push(like(digitos));
            cond += ` OR regexp_replace(concat_ws(' ', telefone, telefone2), '[^0-9]', '', 'g') LIKE $${params.length}`;
        }
        conds.push(`(${cond})`);
    }
    const where = conds.join(' AND ');

    const total = (await um<{ n: number }>(`SELECT count(*)::int AS n FROM clientes WHERE ${where}`, params))?.n ?? 0;
    const ordem = (filtro === 'devendo' ? 'ultimo_movimento_em DESC NULLS LAST, ' : '') + 'nome, sobrenome, id';
    const itens = await query<Cliente>(
        `SELECT ${colsCliente} FROM clientes WHERE ${where} ORDER BY ${ordem} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, porPagina, Math.max(0, pagina - 1) * porPagina],
    );
    return { itens, total };
}

/** Soma do que os clientes devem (créditos não entram). */
export async function totalAReceber(): Promise<number> {
    return (await um<{ v: number }>('SELECT COALESCE(SUM(saldo), 0)::float8 AS v FROM clientes WHERE saldo > 0'))?.v ?? 0;
}

/** Total recebido (sem estornos) hoje. */
export async function recebidoHoje(): Promise<number> {
    return (
        (await um<{ v: number }>(
            `SELECT COALESCE(SUM(valor), 0)::float8 AS v FROM pagamentos WHERE estornado_em IS NULL
             AND em >= ((now() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'`,
        ))?.v ?? 0
    );
}

export type LinhaHistorico =
    | { tipo: 'item'; id: number; nome: string; cor: string | null; qtd: number; preco: number; em: Date; por: string | null }
    | { tipo: 'pagamento'; id: number; valor: number; forma: Forma; estornado_em: Date | null; motivo_estorno: string | null; em: Date; por: string | null; estornado_por: string | null };

/** Histórico da conta: itens das vendas fiado válidas e pagamentos (inclusive estornados). */
export async function historico(id: number, limite: number | null) {
    const sql = `SELECT 'item' AS tipo, i.id, i.nome, i.cor, i.qtd, i.preco::float8 AS preco, NULL::float8 AS valor, NULL AS forma,
                        NULL::timestamptz AS estornado_em, NULL AS motivo_estorno, v.em,
                        u.nome AS por, NULL AS estornado_por
                 FROM venda_itens i JOIN vendas v ON v.id = i.venda_id LEFT JOIN usuarios u ON u.id = v.usuario_id
                 WHERE v.cliente_id = $1 AND v.cancelada_em IS NULL
                 UNION ALL
                 SELECT 'pagamento', p.id, NULL, NULL, NULL, NULL, p.valor::float8, p.forma, p.estornado_em, p.motivo_estorno, p.em,
                        u.nome, ue.nome
                 FROM pagamentos p LEFT JOIN usuarios u ON u.id = p.usuario_id LEFT JOIN usuarios ue ON ue.id = p.estornado_por
                 WHERE p.cliente_id = $1`;
    const total = (await um<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) h`, [id]))?.n ?? 0;
    const itens = await query<LinhaHistorico>(`${sql} ORDER BY em DESC, tipo ASC, id DESC${limite ? ' LIMIT ' + Math.trunc(limite) : ''}`, [id]);
    return { itens, total };
}

export type VendaAvista = {
    id: number;
    em: Date;
    cancelada_em: Date | null;
    motivo_cancelamento: string | null;
    forma: Forma | null;
    total: number;
    por: string | null;
    cancelada_por: string | null;
    itens: { id: number; nome: string; qtd: number }[];
};

/** Vendas à vista de um dia (AAAA-MM-DD), com itens e pagamento. */
export async function avistaDoDia(dia: string): Promise<VendaAvista[]> {
    const vendas = await query<Omit<VendaAvista, 'itens'>>(
        `SELECT v.id, v.em, v.cancelada_em, v.motivo_cancelamento, p.forma, SUM(i.qtd * i.preco)::float8 AS total,
                MAX(u.nome) AS por, MAX(uc.nome) AS cancelada_por
         FROM vendas v
         LEFT JOIN usuarios u ON u.id = v.usuario_id
         LEFT JOIN usuarios uc ON uc.id = v.cancelada_por
         JOIN venda_itens i ON i.venda_id = v.id
         LEFT JOIN pagamentos p ON p.venda_id = v.id
         WHERE v.tipo = 'avista' AND v.em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND v.em < (($1::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
         GROUP BY v.id, p.id
         ORDER BY v.em DESC, v.id DESC`,
        [dia],
    );
    if (vendas.length === 0) return [];
    const itens = await query<{ id: number; venda_id: number; nome: string; qtd: number }>(
        'SELECT id, venda_id, nome, qtd FROM venda_itens WHERE venda_id = ANY($1::int[]) ORDER BY id',
        [vendas.map((v) => v.id)],
    );
    return vendas.map((v) => ({ ...v, itens: itens.filter((i) => i.venda_id === v.id) }));
}

/* ── Relatório ─────────────────────────────────────────────── */

export type Resumo = {
    vazio: boolean;
    recebido: number;
    avista: number;
    fiadoRecebido: number;
    consumido: number;
    itensQtd: number;
    porForma: { id: Forma; rotulo: string; valor: number }[];
    topProd: { nome: string; cor: string | null; qtd: number; valor: number }[];
    porCat: { nome: string; cor: string | null; valor: number }[];
};

/**
 * Números do período [de, ate] (dias AAAA-MM-DD, inclusive), somados no banco.
 * Vendas canceladas e pagamentos estornados ficam de fora.
 */
export async function resumo(de: string, ate: string): Promise<Resumo> {
    const p = [de, ate];
    const pag = (await um<{ recebido: number; avista: number; n: number }>(
        `SELECT COALESCE(SUM(valor), 0)::float8 AS recebido,
                COALESCE(SUM(CASE WHEN venda_id IS NOT NULL THEN valor END), 0)::float8 AS avista,
                count(*)::int AS n
         FROM pagamentos WHERE estornado_em IS NULL AND em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND em < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')`,
        p,
    ))!;
    const formas = await query<{ forma: Forma; valor: number }>(
        `SELECT forma, SUM(valor)::float8 AS valor FROM pagamentos
         WHERE estornado_em IS NULL AND em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND em < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo') GROUP BY forma`,
        p,
    );
    // uma passada só pelos itens: soma por produto e categoria
    const grupos = await query<{ nome: string; cat: string; cor: string | null; qtd: number; valor: number }>(
        `SELECT i.nome, COALESCE(i.cat_nome, 'Sem categoria') AS cat, MAX(i.cor) AS cor,
                SUM(i.qtd)::int AS qtd, SUM(i.qtd * i.preco)::float8 AS valor
         FROM vendas v JOIN venda_itens i ON i.venda_id = v.id
         WHERE v.cancelada_em IS NULL AND v.em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND v.em < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
         GROUP BY i.nome, COALESCE(i.cat_nome, 'Sem categoria')`,
        p,
    );

    const porProduto = new Map<string, Resumo['topProd'][number]>();
    const porCat = new Map<string, Resumo['porCat'][number]>();
    for (const g of grupos) {
        const pr = porProduto.get(g.nome) ?? { nome: g.nome, cor: g.cor, qtd: 0, valor: 0 };
        pr.qtd += g.qtd;
        pr.valor += g.valor;
        porProduto.set(g.nome, pr);
        const c = porCat.get(g.cat) ?? { nome: g.cat, cor: g.cor, valor: 0 };
        c.valor += g.valor;
        porCat.set(g.cat, c);
    }
    const porValor = (a: { valor: number; nome: string }, b: { valor: number; nome: string }) =>
        b.valor - a.valor || a.nome.localeCompare(b.nome, 'pt-BR');
    const prods = [...porProduto.values()].sort(porValor);
    const cats = [...porCat.values()].sort(porValor);
    const r2 = (n: number) => Math.round(n * 100) / 100;

    return {
        vazio: pag.n === 0 && grupos.length === 0,
        recebido: pag.recebido,
        avista: pag.avista,
        fiadoRecebido: r2(pag.recebido - pag.avista),
        consumido: r2(cats.reduce((s, c) => s + c.valor, 0)),
        itensQtd: prods.reduce((s, x) => s + x.qtd, 0),
        porForma: (Object.keys(FORMAS) as Forma[]).map((id) => ({
            id,
            rotulo: FORMAS[id].rotulo,
            valor: formas.find((f) => f.forma === id)?.valor ?? 0,
        })),
        topProd: prods.slice(0, 6),
        porCat: cats,
    };
}

export type LinhaExportacao = {
    data_hora: Date;
    tipo: string;
    cliente: string | null;
    descricao: string;
    categoria: string | null;
    quantidade: number | null;
    preco_unitario: number | null;
    valor: number | null;
    forma: string | null;
    situacao: string;
    usuario: string | null;
    /** de onde veio a linha (as compras só têm o dia, sem hora) */
    origem: 'venda' | 'pagamento' | 'compra';
};

/** Cada item vendido, cada pagamento e cada compra do período, para a planilha. */
export async function linhasExportacao(de: string, ate: string): Promise<LinhaExportacao[]> {
    return query<LinhaExportacao>(
        `SELECT * FROM (
            SELECT v.em AS data_hora, CASE WHEN v.tipo = 'avista' THEN 'Venda à vista' ELSE 'Fiado' END AS tipo,
                   NULLIF(TRIM(concat_ws(' ', c.nome, c.sobrenome)), '') AS cliente,
                   i.nome AS descricao, i.cat_nome AS categoria, i.qtd AS quantidade, i.preco::float8 AS preco_unitario,
                   (i.qtd * i.preco)::float8 AS valor, NULL AS forma,
                   CASE WHEN v.cancelada_em IS NULL THEN '' ELSE 'cancelada' END AS situacao, u.nome AS usuario, 'venda' AS origem
            FROM vendas v JOIN venda_itens i ON i.venda_id = v.id LEFT JOIN clientes c ON c.id = v.cliente_id
            LEFT JOIN usuarios u ON u.id = v.usuario_id
            WHERE v.em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND v.em < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
            UNION ALL
            SELECT p.em, CASE WHEN p.venda_id IS NULL THEN 'Pagamento de fiado' ELSE 'Pagamento à vista' END,
                   NULLIF(TRIM(concat_ws(' ', c.nome, c.sobrenome)), ''), 'Pagamento', NULL, NULL, NULL,
                   p.valor::float8, p.forma, CASE WHEN p.estornado_em IS NULL THEN '' ELSE 'estornado' END, u.nome, 'pagamento'
            FROM pagamentos p LEFT JOIN clientes c ON c.id = p.cliente_id LEFT JOIN usuarios u ON u.id = p.usuario_id
            WHERE p.em >= ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AND p.em < (($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
            UNION ALL
            SELECT co.emissao::timestamp AT TIME ZONE 'America/Sao_Paulo',
                   'Compra · ' || CASE co.documento WHEN 'nota' THEN 'Nota fiscal' WHEN 'boleto' THEN 'Boleto' ELSE 'Outro' END,
                   co.fornecedor,
                   COALESCE(NULLIF(co.descricao, ''), 'Compra') || CASE WHEN co.numero <> '' THEN ' (nº ' || co.numero || ')' ELSE '' END,
                   NULL, NULL, NULL, co.valor::float8, NULL,
                   CASE WHEN co.cancelada_em IS NOT NULL THEN 'cancelada'
                        WHEN co.pago_em IS NOT NULL THEN 'pago em ' || to_char(co.pago_em, 'DD/MM/YYYY')
                        WHEN co.vencimento IS NOT NULL THEN 'a pagar · vence ' || to_char(co.vencimento, 'DD/MM/YYYY')
                        ELSE 'a pagar' END,
                   u.nome, 'compra'
            FROM compras co LEFT JOIN usuarios u ON u.id = co.usuario_id
            WHERE co.emissao BETWEEN $1::date AND $2::date
        ) x ORDER BY data_hora, tipo`,
        [de, ate],
    );
}

/* ── Compras (notas fiscais e boletos) ─────────────────────── */

export type Compra = {
    id: number;
    documento: 'nota' | 'boleto' | 'outro';
    fornecedor: string;
    numero: string;
    descricao: string;
    valor: number;
    emissao: string; // AAAA-MM-DD
    vencimento: string | null;
    pago_em: string | null;
    por: string | null;
    cancelada_em: Date | null;
    motivo_cancelamento: string | null;
    cancelada_por: string | null;
    /** tipo do anexo (image/jpeg, application/pdf...) ou null sem anexo */
    anexo_tipo: string | null;
    lancada_em: Date;
};

// datas (tipo date) saem como texto AAAA-MM-DD para não passarem por fuso
const CAMPOS_COMPRA = `c.id, c.documento, c.fornecedor, c.numero, c.descricao, c.valor::float8 AS valor,
    to_char(c.emissao, 'YYYY-MM-DD') AS emissao, to_char(c.vencimento, 'YYYY-MM-DD') AS vencimento,
    to_char(c.pago_em, 'YYYY-MM-DD') AS pago_em, u.nome AS por,
    c.cancelada_em, c.motivo_cancelamento, uc.nome AS cancelada_por, c.anexo_tipo, c.created_at AS lancada_em
    FROM compras c LEFT JOIN usuarios u ON u.id = c.usuario_id LEFT JOIN usuarios uc ON uc.id = c.cancelada_por`;

/** Compras com data entre [de, ate] (inclusive), as mais recentes primeiro. */
export async function compras(de: string, ate: string): Promise<Compra[]> {
    return query<Compra>(`SELECT ${CAMPOS_COMPRA} WHERE c.emissao BETWEEN $1::date AND $2::date ORDER BY c.emissao DESC, c.id DESC`, [de, ate]);
}

/** Uma compra (tela de detalhes). */
export async function compra(id: number): Promise<Compra | null> {
    return um<Compra>(`SELECT ${CAMPOS_COMPRA} WHERE c.id = $1`, [id]);
}

/** Tudo que ainda falta pagar (de qualquer data), vencendo primeiro. */
export async function comprasAPagar(): Promise<Compra[]> {
    return query<Compra>(
        `SELECT ${CAMPOS_COMPRA} WHERE c.pago_em IS NULL AND c.cancelada_em IS NULL ORDER BY c.vencimento NULLS LAST, c.emissao, c.id`,
    );
}

/** Fornecedores já usados (para sugerir no formulário). */
export async function fornecedores(): Promise<string[]> {
    const r = await query<{ fornecedor: string }>(
        'SELECT fornecedor FROM compras GROUP BY fornecedor ORDER BY MAX(emissao) DESC, fornecedor LIMIT 200',
    );
    return r.map((x) => x.fornecedor);
}
