import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { Icone } from '@/components/Icone';
import { CabecalhoPagina, EstadoVazio, Pagina } from '@/components/ui';
import { exigirUsuario } from '@/lib/auth';
import { DOCUMENTOS } from '@/lib/config';
import * as dados from '@/lib/dados';
import { brl, diaBr, diaDe, horaDe } from '@/lib/formato';
import { BotaoAnexarCompra, BotaoCancelarCompra, BotaoDesfazerPagamento, BotaoPagarCompra } from '../formularios';

export const metadata: Metadata = { title: 'Compra' };

/** Detalhes de uma compra: os dados lançados e a foto/PDF juntos. */
export default function DetalheCompra({ params }: PageProps<'/compras/[id]'>) {
    return (
        <Pagina>
            <Suspense fallback={<div className="vazio">Carregando…</div>}>
                <Conteudo params={params} />
            </Suspense>
        </Pagina>
    );
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
    return (
        <div className="flex items-start justify-between gap-3 border-b border-linha py-2.5 last:border-b-0">
            <span className="shrink-0 text-[15px] text-suave">{rotulo}</span>
            <span className="min-w-0 text-right text-[15px] font-semibold break-words">{children}</span>
        </div>
    );
}

async function Conteudo({ params }: Pick<PageProps<'/compras/[id]'>, 'params'>) {
    await exigirUsuario();
    const id = Number((await params).id);
    await connection();
    const c = Number.isSafeInteger(id) && id > 0 ? await dados.compra(id) : null;
    if (!c) {
        return (
            <>
                <CabecalhoPagina titulo="Compra" voltarPara="/compras" />
                <EstadoVazio titulo="Compra não encontrada." />
            </>
        );
    }

    const hoje = diaDe(new Date());
    const cancelada = c.cancelada_em !== null;
    const vencida = !c.pago_em && c.vencimento !== null && c.vencimento < hoje;
    const resumo = `${c.fornecedor} · ${brl(c.valor)}`;
    const ehPdf = c.anexo_tipo === 'application/pdf';
    const urlAnexo = `/compras/${c.id}/anexo`;
    // volta para o mês da compra, onde ela aparece na lista
    const inicioMes = c.emissao.slice(0, 8) + '01';
    const [ano, mes] = c.emissao.split('-').map(Number);
    const fimMes = new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
    const voltar =
        inicioMes === hoje.slice(0, 8) + '01'
            ? '/compras'
            : `/compras?${new URLSearchParams({ p: 'personalizado', de: inicioMes, ate: fimMes < hoje ? fimMes : hoje })}`;

    return (
        <>
            <CabecalhoPagina titulo={c.fornecedor} voltarPara={voltar} subtitulo={`${DOCUMENTOS[c.documento]}${c.numero ? ` nº ${c.numero}` : ''}`} />

            <div
                className={`mb-3 flex items-center justify-between rounded-2xl border-2 px-[18px] py-4 ${
                    cancelada
                        ? 'border-linha bg-fundo'
                        : c.pago_em
                          ? 'border-verde-borda bg-verde-fundo'
                          : vencida
                            ? 'border-vermelho-borda bg-vermelho-fundo'
                            : 'border-ambar-borda bg-ambar-claro'
                }`}
            >
                <div>
                    <div className="sobretitulo">
                        {cancelada ? 'Cancelada' : c.pago_em ? `Pago em ${diaBr(c.pago_em)}` : vencida ? 'Vencida · a pagar' : 'A pagar'}
                    </div>
                    <div className={`titulo text-[32px] leading-tight ${cancelada ? 'text-suave line-through' : c.pago_em ? 'text-verde' : vencida ? 'text-vermelho' : 'text-ambar-escuro'}`}>
                        {brl(c.valor)}
                    </div>
                </div>
                {!cancelada && !c.pago_em ? <BotaoPagarCompra compraId={c.id} descricao={resumo} hoje={hoje} /> : null}
            </div>

            <section className="cartao mb-3 px-[18px] py-2">
                <Linha rotulo="Tipo">{DOCUMENTOS[c.documento]}</Linha>
                <Linha rotulo="Fornecedor">{c.fornecedor}</Linha>
                {c.numero ? <Linha rotulo="Número">{c.numero}</Linha> : null}
                {c.descricao ? <Linha rotulo="O que foi comprado">{c.descricao}</Linha> : null}
                <Linha rotulo="Data da compra">{diaBr(c.emissao)}</Linha>
                <Linha rotulo="Vencimento">{c.vencimento ? diaBr(c.vencimento) : '—'}</Linha>
                <Linha rotulo="Pagamento">{c.pago_em ? diaBr(c.pago_em) : cancelada ? '—' : 'Ainda não pago'}</Linha>
                <Linha rotulo="Lançado">
                    {diaBr(diaDe(c.lancada_em))} às {horaDe(c.lancada_em)}
                    {c.por ? ` · ${c.por}` : ''}
                </Linha>
                {cancelada ? (
                    <Linha rotulo="Cancelada">
                        <span className="text-vermelho">
                            {diaBr(diaDe(c.cancelada_em!))} · {c.motivo_cancelamento}
                            {c.cancelada_por ? ` · por ${c.cancelada_por}` : ''}
                        </span>
                    </Linha>
                ) : null}
            </section>

            <section className="cartao mb-3 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-[18px] py-3">
                    <h2 className="titulo text-lg">{ehPdf ? 'PDF' : 'Foto'} {c.documento === 'boleto' ? 'do boleto' : 'da nota'}</h2>
                    {c.anexo_tipo ? (
                        <a href={urlAnexo} target="_blank" rel="noopener" className="toque inline-flex items-center gap-1 text-sm font-bold text-azul">
                            <Icone nome="download" tamanho={16} /> Abrir em tela cheia
                        </a>
                    ) : null}
                </div>
                {!c.anexo_tipo ? (
                    <div className="border-t border-linha px-[18px] py-5 text-center text-sm text-suave">
                        Nenhuma foto anexada.
                        {!cancelada ? (
                            <div className="mt-2">
                                <BotaoAnexarCompra compraId={c.id} descricao={resumo} />
                            </div>
                        ) : null}
                    </div>
                ) : ehPdf ? (
                    // celular costuma não mostrar PDF dentro da página: o link acima abre no leitor
                    <object data={urlAnexo} type="application/pdf" className="h-[70vh] w-full border-t border-linha">
                        <div className="px-[18px] py-5 text-center text-sm text-suave">
                            Toque em &ldquo;Abrir em tela cheia&rdquo; para ver o PDF.
                        </div>
                    </object>
                ) : (
                    <a href={urlAnexo} target="_blank" rel="noopener" className="block border-t border-linha bg-fundo">
                        {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado servido pela rota com login */}
                        <img src={urlAnexo} alt={`Foto ${c.documento === 'boleto' ? 'do boleto' : 'da nota'} de ${c.fornecedor}`} className="mx-auto max-h-[80vh] w-auto max-w-full" />
                    </a>
                )}
            </section>

            {!cancelada ? (
                <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 px-1">
                    {c.pago_em ? <BotaoDesfazerPagamento compraId={c.id} /> : null}
                    <BotaoCancelarCompra compraId={c.id} descricao={resumo} />
                </div>
            ) : null}
        </>
    );
}
