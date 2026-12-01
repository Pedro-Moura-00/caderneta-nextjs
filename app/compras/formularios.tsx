'use client';

import { useState } from 'react';
import { Icone } from '@/components/Icone';
import { BotaoConfirmar, Modal, novoToken, useAcao, useModal } from '@/components/interativos';
import { Campo, CampoMoeda } from '@/components/ui';
import { cancelarCompra, desfazerPagamentoCompra, lancarCompra, pagarCompra } from '@/lib/acoes-compras';
import { DOCUMENTOS, type Documento } from '@/lib/config';

const IDS_DOCUMENTOS = Object.keys(DOCUMENTOS) as Documento[];

/** Botão "Lançar nota / boleto" com o formulário da compra. */
export function BotaoNovaCompra({ hoje, fornecedores, className }: { hoje: string; fornecedores: string[]; className?: string }) {
    const m = useModal();
    const [executar, pendente] = useAcao();
    const [documento, setDocumento] = useState<Documento>('nota');
    // nota fiscal costuma ser paga na hora; boleto fica para o vencimento
    const [pago, setPago] = useState(true);
    const [token, setToken] = useState(novoToken);
    // muda a cada envio certo: o formulário volta limpo na próxima vez
    const [versao, setVersao] = useState(0);

    const escolher = (d: Documento) => {
        setDocumento(d);
        setPago(d !== 'boleto');
    };

    return (
        <>
            <button type="button" onClick={() => m.abrir(true)} className={className}>
                <Icone nome="file-text" tamanho={24} /> Lançar nota / boleto
            </button>
            <Modal aberto={m.aberto} aoFechar={m.fechar} titulo="Lançar compra" largura="max-w-[560px]">
                <form
                    key={versao}
                    className="modal-corpo"
                    onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        executar(
                            () => lancarCompra(fd),
                            () => {
                                setToken(novoToken());
                                setVersao((v) => v + 1);
                                escolher('nota');
                                m.fechar();
                            },
                        );
                    }}
                >
                    <input type="hidden" name="operacao" value={token} />
                    <input type="hidden" name="documento" value={documento} />
                    <input type="hidden" name="pago" value={pago ? 'sim' : 'nao'} />

                    <span className="rotulo">Tipo</span>
                    <div className="mt-1 mb-3 grid grid-cols-3 gap-2">
                        {IDS_DOCUMENTOS.map((d) => (
                            <button key={d} type="button" className="opcao min-h-12 text-[15px]" aria-pressed={d === documento} onClick={() => escolher(d)}>
                                {DOCUMENTOS[d]}
                            </button>
                        ))}
                    </div>

                    <Campo rotulo="Fornecedor (de quem comprou)" name="fornecedor" maxLength={120} list="lista-fornecedores" autoComplete="off" required />
                    <datalist id="lista-fornecedores">
                        {fornecedores.map((f) => (
                            <option key={f} value={f} />
                        ))}
                    </datalist>
                    <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
                        <Campo rotulo="Número (opcional)" name="numero" maxLength={60} autoComplete="off" />
                        <Campo rotulo="Data da compra" name="emissao" type="date" defaultValue={hoje} max={hoje} required />
                    </div>
                    <Campo rotulo="O que foi comprado (opcional)" name="descricao" maxLength={200} placeholder="Ex.: 10 caixas de cerveja, gelo" autoComplete="off" />
                    <CampoMoeda rotulo="Valor total" name="valor" required />
                    <Campo rotulo={documento === 'boleto' ? 'Vencimento' : 'Vencimento (opcional)'} name="vencimento" type="date" required={documento === 'boleto' && !pago} />

                    <span className="rotulo">Já foi pago?</span>
                    <div className="mt-1 mb-3 grid grid-cols-2 gap-2">
                        <button type="button" className="opcao min-h-12 text-[15px]" aria-pressed={pago} onClick={() => setPago(true)}>
                            Sim, já paguei
                        </button>
                        <button type="button" className="opcao min-h-12 text-[15px]" aria-pressed={!pago} onClick={() => setPago(false)}>
                            Não, falta pagar
                        </button>
                    </div>
                    {pago ? <Campo rotulo="Pago em" name="pago_em" type="date" defaultValue={hoje} max={hoje} required /> : null}

                    <button type="submit" disabled={pendente} aria-busy={pendente || undefined} className="btn btn-g btn-verde mt-2 w-full">
                        <Icone nome="check" tamanho={22} /> Lançar compra
                    </button>
                </form>
            </Modal>
        </>
    );
}

/** "Marcar como pago": pergunta o dia do pagamento. */
export function BotaoPagarCompra({ compraId, descricao, hoje }: { compraId: number; descricao: string; hoje: string }) {
    const m = useModal();
    const [executar, pendente] = useAcao();
    return (
        <>
            <button type="button" onClick={() => m.abrir(true)} className="toque inline-flex items-center gap-1 text-sm font-bold text-verde">
                <Icone nome="check" tamanho={16} /> Marcar como pago
            </button>
            <Modal aberto={m.aberto} aoFechar={m.fechar} titulo="Marcar como pago" largura="max-w-[440px]">
                <form
                    className="modal-corpo"
                    onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        executar(() => pagarCompra(compraId, fd), m.fechar);
                    }}
                >
                    <p className="mb-4 rounded-2xl border-2 border-linha bg-fundo p-3 text-center text-[15px] font-semibold">{descricao}</p>
                    <Campo rotulo="Pago em" name="pago_em" type="date" defaultValue={hoje} max={hoje} required />
                    <button type="submit" disabled={pendente} aria-busy={pendente || undefined} className="btn btn-g btn-verde w-full">
                        <Icone nome="check" tamanho={22} /> Confirmar pagamento
                    </button>
                </form>
            </Modal>
        </>
    );
}

/** Volta uma compra paga para "a pagar". */
export function BotaoDesfazerPagamento({ compraId }: { compraId: number }) {
    return (
        <BotaoConfirmar
            pergunta='Voltar essa compra para "a pagar"?'
            acao={() => desfazerPagamentoCompra(compraId)}
            className="toque inline-flex items-center gap-1 text-sm font-bold text-suave"
        >
            <Icone nome="rotate-ccw" tamanho={16} /> Desfazer pagamento
        </BotaoConfirmar>
    );
}

/** "Cancelar" com o motivo; a compra continua listada, riscada. */
export function BotaoCancelarCompra({ compraId, descricao }: { compraId: number; descricao: string }) {
    const m = useModal();
    const [executar, pendente] = useAcao();
    return (
        <>
            <button type="button" onClick={() => m.abrir(true)} className="toque inline-flex items-center gap-1 text-sm font-bold text-vermelho">
                <Icone nome="x" tamanho={16} /> Cancelar
            </button>
            <Modal aberto={m.aberto} aoFechar={m.fechar} titulo="Cancelar compra" largura="max-w-[480px]">
                <form
                    className="modal-corpo"
                    onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        executar(() => cancelarCompra(compraId, fd), m.fechar);
                    }}
                >
                    <p className="mb-3 rounded-2xl border-2 border-linha bg-fundo p-3 text-center text-[15px] font-semibold">{descricao}</p>
                    <p className="mb-4 text-sm text-suave">O valor sai dos gastos. A compra continua listada, marcada como cancelada.</p>
                    <Campo rotulo="Motivo (opcional)" name="motivo" placeholder="Ex.: lançada duas vezes" maxLength={200} />
                    <button type="submit" disabled={pendente} aria-busy={pendente || undefined} className="btn btn-g btn-contorno-vermelho w-full">
                        <Icone nome="x" tamanho={22} /> Cancelar compra
                    </button>
                </form>
            </Modal>
        </>
    );
}
