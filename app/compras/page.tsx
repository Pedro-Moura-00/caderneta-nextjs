import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { Icone } from '@/components/Icone';
import { CabecalhoPagina, EstadoVazio, Pagina } from '@/components/ui';
import { exigirUsuario } from '@/lib/auth';
import { DOCUMENTOS } from '@/lib/config';
import * as dados from '@/lib/dados';
import type { Compra } from '@/lib/dados';
import { brl, diaBr, diaDe } from '@/lib/formato';
import { lerPeriodo, rotuloPeriodo } from '../relatorios/periodo';
import { BotaoAnexarCompra, BotaoCancelarCompra, BotaoDesfazerPagamento, BotaoNovaCompra, BotaoPagarCompra } from './formularios';

export const metadata: Metadata = { title: 'Compras' };

const ABAS = [
    ['dia', 'Dia'],
    ['semana', 'Semana'],
    ['mes', 'Mês'],
    ['ano', 'Ano'],
] as const;

/** Notas fiscais e boletos das compras do bar, comparados com o que entrou das vendas. */
export default function Compras({ searchParams }: PageProps<'/compras'>) {
    return (
        <Pagina>
            <CabecalhoPagina titulo="Compras" />
            <Suspense fallback={<div className="vazio">Carregando…</div>}>
                <Conteudo searchParams={searchParams} />
            </Suspense>
        </Pagina>
    );
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const soma = (lista: Compra[]) => r2(lista.reduce((s, c) => s + c.valor, 0));
const resumoCompra = (c: Compra) => `${c.fornecedor} · ${brl(c.valor)}`;

async function Conteudo({ searchParams }: Pick<PageProps<'/compras'>, 'searchParams'>) {
    await exigirUsuario();
    const sp = await searchParams;
    await connection();
    const hoje = diaDe(new Date());
    // sem período na URL, mostra o mês (compras costumam ser vistas por mês)
    const { periodo, de, ate } = lerPeriodo(sp.p || sp.de ? sp : { p: 'mes' }, hoje);

    const [lista, aPagar, vendas, fornecedores] = await Promise.all([
        dados.compras(de, ate),
        dados.comprasAPagar(),
        dados.resumo(de, ate),
        dados.fornecedores(),
    ]);
    const validas = lista.filter((c) => !c.cancelada_em);
    const gasto = soma(validas);
    const gastoPago = soma(validas.filter((c) => c.pago_em));
    const gastoAberto = r2(gasto - gastoPago);
    const resultado = r2(vendas.recebido - gasto);

    const totalAPagar = soma(aPagar);
    const vencidas = aPagar.filter((c) => c.vencimento !== null && c.vencimento < hoje);

    const porFornecedor = [
        ...validas.reduce((m, c) => m.set(c.fornecedor, (m.get(c.fornecedor) ?? 0) + c.valor), new Map<string, number>()),
    ]
        .map(([nome, valor]) => ({ nome, valor: r2(valor) }))
        .sort((a, b) => b.valor - a.valor || a.nome.localeCompare(b.nome, 'pt-BR'))
        .slice(0, 6);
    const maiorFornecedor = Math.max(1, ...porFornecedor.map((f) => f.valor));

    return (
        <>
            <BotaoNovaCompra hoje={hoje} fornecedores={fornecedores} className="btn btn-g btn-verde mb-4 w-full" />

            {aPagar.length > 0 ? (
                <section className={`mb-4 rounded-2xl border-2 px-[18px] py-4 ${vencidas.length ? 'border-vermelho-borda bg-vermelho-fundo' : 'border-ambar-borda bg-ambar-claro'}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <div>
                            <div className="sobretitulo">A pagar · {aPagar.length} conta(s)</div>
                            <div className={`titulo text-[28px] leading-tight ${vencidas.length ? 'text-vermelho' : 'text-ambar-escuro'}`}>{brl(totalAPagar)}</div>
                        </div>
                        {vencidas.length ? (
                            <span className="flex items-center gap-1 text-sm font-bold text-vermelho">
                                <Icone nome="alert-triangle" tamanho={18} /> {vencidas.length} vencida(s)
                            </span>
                        ) : null}
                    </div>
                    <div className="flex flex-col gap-2">
                        {aPagar.map((c) => {
                            const vencida = c.vencimento !== null && c.vencimento < hoje;
                            return (
                                <div key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-painel px-3 py-2">
                                    <Link href={`/compras/${c.id}`} className="toque min-w-0 flex-1">
                                        <span className="block truncate text-[15px] font-bold underline decoration-linha underline-offset-4">
                                            {c.fornecedor}
                                            {c.anexo_tipo ? <span className="ml-1 inline-block align-middle text-azul"><Icone nome="paperclip" tamanho={14} /></span> : null}
                                        </span>
                                        <span className={`block text-[13px] ${vencida ? 'font-bold text-vermelho' : 'text-suave'}`}>
                                            {DOCUMENTOS[c.documento]}
                                            {c.vencimento ? ` · ${vencida ? 'venceu' : c.vencimento === hoje ? 'vence hoje,' : 'vence'} ${diaBr(c.vencimento)}` : ' · sem vencimento'}
                                        </span>
                                    </Link>
                                    <span className="titulo text-lg">{brl(c.valor)}</span>
                                    <BotaoPagarCompra compraId={c.id} descricao={resumoCompra(c)} hoje={hoje} />
                                </div>
                            );
                        })}
                    </div>
                </section>
            ) : null}

            <nav className="mb-3 grid grid-cols-4 gap-2" aria-label="Período">
                {ABAS.map(([pid, rot]) => (
                    <Link
                        key={pid}
                        href={`/compras?p=${pid}`}
                        className="opcao min-h-[50px] text-[15px]"
                        aria-pressed={pid === periodo}
                        aria-current={pid === periodo ? 'page' : undefined}
                    >
                        {rot}
                    </Link>
                ))}
            </nav>
            <form method="get" action="/compras" className="mb-3 flex flex-wrap items-end gap-2" aria-label="Período personalizado" key={`${de}-${ate}`}>
                <input type="hidden" name="p" value="personalizado" />
                <label className="min-w-[130px] flex-1">
                    <span className="rotulo">De</span>
                    <input type="date" name="de" defaultValue={de} max={hoje} className="campo h-[46px] text-base" />
                </label>
                <label className="min-w-[130px] flex-1">
                    <span className="rotulo">Até</span>
                    <input type="date" name="ate" defaultValue={ate} max={hoje} className="campo h-[46px] text-base" />
                </label>
                <button type="submit" className="opcao h-[46px] px-4 text-[15px]" aria-pressed={periodo === 'personalizado'}>
                    Ver período
                </button>
            </form>
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-suave capitalize">{rotuloPeriodo(periodo, de, ate)}</span>
                <a
                    href={`/relatorios/exportar?${new URLSearchParams({ de, ate })}`}
                    className="toque inline-flex items-center gap-1 text-sm font-bold text-ambar-escuro"
                >
                    <Icone nome="download" tamanho={16} /> Exportar planilha (CSV)
                </a>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border-2 border-verde-borda bg-verde-fundo px-[18px] py-4">
                    <div className="sobretitulo">Recebido das vendas</div>
                    <div className="titulo text-[28px] leading-tight text-verde">{brl(vendas.recebido)}</div>
                </div>
                <div className="rounded-2xl border-2 border-vermelho-borda bg-vermelho-fundo px-[18px] py-4">
                    <div className="sobretitulo">Gasto com compras</div>
                    <div className="titulo text-[28px] leading-tight text-vermelho">{brl(gasto)}</div>
                </div>
            </div>
            <section className="cartao mb-4 px-[18px] py-4">
                <div className="flex items-center justify-between py-1">
                    <span className="text-[15px] font-medium text-suave">Recebido das vendas</span>
                    <span className="titulo text-lg text-verde">{brl(vendas.recebido)}</span>
                </div>
                <div className="flex items-center justify-between py-1">
                    <span className="text-[15px] font-medium text-suave">
                        Compras já pagas
                    </span>
                    <span className="titulo text-lg text-vermelho">− {brl(gastoPago)}</span>
                </div>
                <div className="flex items-center justify-between py-1">
                    <span className="text-[15px] font-medium text-suave">Compras a pagar</span>
                    <span className="titulo text-lg text-vermelho">− {brl(gastoAberto)}</span>
                </div>
                <div className="my-2 h-px bg-linha" />
                <div className="flex items-center justify-between py-1">
                    <span className="text-[15px] font-bold">{resultado >= 0 ? 'Sobrou no período' : 'Faltou no período'}</span>
                    <span className={`titulo text-[24px] ${resultado >= 0 ? 'text-verde' : 'text-vermelho'}`}>{brl(Math.abs(resultado))}</span>
                </div>
                <p className="mt-1 text-xs text-suave">Recebido = dinheiro que entrou das vendas (à vista e fiado pago). Gasto = compras com data no período, pagas ou não.</p>
            </section>

            {porFornecedor.length > 0 ? (
                <section className="cartao mb-4 px-[18px] py-4">
                    <h2 className="titulo mb-3 text-lg">Por fornecedor</h2>
                    {porFornecedor.map((f) => (
                        <div key={f.nome} className="mb-3">
                            <div className="mb-1 flex items-center justify-between gap-2">
                                <span className="truncate text-[15px] font-semibold">{f.nome}</span>
                                <span className="titulo shrink-0 text-base">{brl(f.valor)}</span>
                            </div>
                            <div className="h-2.5 overflow-hidden rounded-full bg-fundo">
                                <div className="h-full rounded-full bg-vermelho" style={{ width: `${Math.max(3, (f.valor / maiorFornecedor) * 100).toFixed(1)}%` }} />
                            </div>
                        </div>
                    ))}
                </section>
            ) : null}

            <h2 className="titulo mb-2 text-lg">Notas e boletos do período</h2>
            {lista.length === 0 ? (
                <EstadoVazio titulo="Nenhuma compra lançada nesse período." texto='Toque em "Lançar nota / boleto".' />
            ) : (
                <div className="flex flex-col gap-2">
                    {lista.map((c) => {
                        const cancelada = c.cancelada_em !== null;
                        return (
                            <article key={c.id} className={`cartao px-4 py-3 ${cancelada ? 'opacity-70' : ''}`}>
                                <Link href={`/compras/${c.id}`} className="toque flex items-start gap-2">
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[17px] font-bold">{c.fornecedor}</span>
                                        <span className="block text-[13px] text-suave">
                                            {DOCUMENTOS[c.documento]}
                                            {c.numero ? ` nº ${c.numero}` : ''} · {diaBr(c.emissao)}
                                            {c.por ? ` · ${c.por}` : ''}
                                        </span>
                                    </span>
                                    <span className={`titulo shrink-0 text-xl ${cancelada ? 'text-suave line-through' : ''}`}>{brl(c.valor)}</span>
                                    <Icone nome="chevron-right" tamanho={20} cor="#75817A" />
                                </Link>
                                {c.descricao ? <div className="mt-1 text-sm">{c.descricao}</div> : null}
                                {c.anexo_tipo ? (
                                    <Link href={`/compras/${c.id}`} className="toque mt-1.5 inline-flex items-center gap-1 text-sm font-bold text-azul">
                                        <Icone nome="paperclip" tamanho={16} /> {c.anexo_tipo === 'application/pdf' ? 'Ver nota com PDF' : 'Ver nota com foto'}
                                    </Link>
                                ) : null}
                                {cancelada ? (
                                    <div className="mt-2 text-sm font-semibold text-vermelho">
                                        Cancelada · {c.motivo_cancelamento}
                                        {c.cancelada_por ? ` · por ${c.cancelada_por}` : ''}
                                    </div>
                                ) : (
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                                        {c.pago_em ? (
                                            <span className="flex items-center gap-1 text-sm font-bold text-verde">
                                                <Icone nome="check" tamanho={16} /> Pago em {diaBr(c.pago_em)}
                                            </span>
                                        ) : (
                                            <span className={`text-sm font-bold ${c.vencimento && c.vencimento < hoje ? 'text-vermelho' : 'text-ambar-escuro'}`}>
                                                A pagar{c.vencimento ? ` · vence ${diaBr(c.vencimento)}` : ''}
                                            </span>
                                        )}
                                        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                                            {c.pago_em ? (
                                                <BotaoDesfazerPagamento compraId={c.id} />
                                            ) : (
                                                <BotaoPagarCompra compraId={c.id} descricao={resumoCompra(c)} hoje={hoje} />
                                            )}
                                            {c.anexo_tipo ? null : <BotaoAnexarCompra compraId={c.id} descricao={resumoCompra(c)} />}
                                            <BotaoCancelarCompra compraId={c.id} descricao={resumoCompra(c)} />
                                        </span>
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            )}
        </>
    );
}
