'use client';

import { useEffect, useRef, useState } from 'react';
import { Icone } from '@/components/Icone';
import { BotaoConfirmar, Modal, novoToken, useAcao, useModal } from '@/components/interativos';
import { Campo, CampoMoeda } from '@/components/ui';
import { anexarCompra, cancelarCompra, desfazerPagamentoCompra, lancarCompra, pagarCompra } from '@/lib/acoes-compras';
import { ANEXO_MAX_MB, DOCUMENTOS, type Documento } from '@/lib/config';

const IDS_DOCUMENTOS = Object.keys(DOCUMENTOS) as Documento[];

/* ── Foto/PDF da nota ──────────────────────────────────────── */

const LADO_MAXIMO = 2000; // px: legível para nota fiscal e bem mais leve que a foto original

/** Reduz fotos grandes (celular) para JPEG antes de enviar; PDF vai como está. */
async function prepararArquivo(f: File): Promise<File> {
    if (f.type === 'application/pdf' || !f.type.startsWith('image/')) return f;
    const img = await createImageBitmap(f);
    const escala = Math.min(1, LADO_MAXIMO / Math.max(img.width, img.height));
    if (escala === 1 && f.size <= 1.5 * 1024 * 1024 && f.type !== 'image/heic') return f;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * escala);
    canvas.height = Math.round(img.height * escala);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob) throw new Error('não deu para converter a foto');
    return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}

type Anexo = { arquivo: File | null; erro: string; preparando: boolean };
const SEM_ANEXO: Anexo = { arquivo: null, erro: '', preparando: false };

/**
 * Campo "Foto da nota/boleto" com dois botões: câmera ou galeria/PDF.
 * No Android, abrir a câmera pelo navegador pode fazer o celular fechar a página por falta de memória;
 * pela galeria isso quase não acontece (e o formulário da compra guarda um rascunho, ver BotaoNovaCompra).
 */
function CampoAnexo({
    rotulo,
    anexo,
    setAnexo,
    antesDeAbrir,
}: {
    rotulo: string;
    anexo: Anexo;
    setAnexo: (a: Anexo) => void;
    antesDeAbrir?: () => void;
}) {
    const mb = (n: number) => (n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    async function escolhido(e: React.ChangeEvent<HTMLInputElement>) {
        const f = e.currentTarget.files?.[0];
        e.currentTarget.value = ''; // deixa escolher o mesmo arquivo de novo
        if (!f) return;
        setAnexo({ arquivo: null, erro: '', preparando: true });
        try {
            const pronto = await prepararArquivo(f);
            if (pronto.size > ANEXO_MAX_MB * 1024 * 1024) {
                setAnexo({ arquivo: null, erro: `Arquivo grande demais (máx. ${ANEXO_MAX_MB} MB).`, preparando: false });
            } else {
                setAnexo({ arquivo: pronto, erro: '', preparando: false });
            }
        } catch {
            setAnexo({ arquivo: null, erro: 'Não deu para ler esse arquivo. Envie uma foto (JPG/PNG) ou PDF.', preparando: false });
        }
    }
    const botao = 'opcao min-h-12 cursor-pointer text-[15px] has-[:focus-visible]:outline-2';
    return (
        <div className="mb-3">
            <span className="rotulo">{rotulo}</span>
            <div className="mt-1 grid grid-cols-2 gap-2">
                <label className={botao}>
                    <Icone nome="camera" tamanho={20} /> Tirar foto
                    <input type="file" accept="image/*" capture="environment" className="sr-only" onClick={antesDeAbrir} onChange={escolhido} />
                </label>
                <label className={botao}>
                    <Icone nome="paperclip" tamanho={20} /> Galeria / PDF
                    <input type="file" accept="image/*,application/pdf" className="sr-only" onClick={antesDeAbrir} onChange={escolhido} />
                </label>
            </div>
            {anexo.preparando ? (
                <div className="mt-2 text-sm text-suave">Preparando…</div>
            ) : anexo.arquivo ? (
                <div className="mt-2 flex items-center gap-2 text-sm">
                    <Icone nome="check" tamanho={16} cor="#2F9E44" />
                    <span className="min-w-0 flex-1 truncate font-semibold">
                        {anexo.arquivo.name} · {mb(anexo.arquivo.size)} MB
                    </span>
                    <button type="button" className="toque font-bold text-vermelho" onClick={() => setAnexo(SEM_ANEXO)}>
                        Tirar
                    </button>
                </div>
            ) : (
                <div className="mt-1.5 text-xs text-suave">Se a página recarregar ao abrir a câmera, tire a foto antes e use &ldquo;Galeria / PDF&rdquo;.</div>
            )}
            {anexo.erro ? <div className="mt-1 text-sm font-semibold text-vermelho">{anexo.erro}</div> : null}
        </div>
    );
}

/* ── Rascunho da compra (sobrevive se o celular recarregar a página) ── */

const CHAVE_RASCUNHO = 'caderneta:rascunho-compra';
const VALIDADE_RASCUNHO = 2 * 60 * 60 * 1000; // 2 horas
const CAMPOS_RASCUNHO = ['documento', 'pago', 'fornecedor', 'numero', 'emissao', 'descricao', 'valor', 'vencimento', 'pago_em'] as const;
type Rascunho = Partial<Record<(typeof CAMPOS_RASCUNHO)[number], string>>;

function guardarRascunho(form: HTMLFormElement) {
    const fd = new FormData(form);
    const r: Rascunho = {};
    for (const c of CAMPOS_RASCUNHO) {
        const v = fd.get(c);
        if (typeof v === 'string') r[c] = v;
    }
    try {
        localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify({ em: Date.now(), r }));
    } catch {
        // navegador sem espaço ou em modo privado: segue sem rascunho
    }
}

function lerRascunho(): Rascunho | null {
    try {
        const bruto = JSON.parse(localStorage.getItem(CHAVE_RASCUNHO) ?? 'null') as { em: number; r: Rascunho } | null;
        if (!bruto || Date.now() - bruto.em > VALIDADE_RASCUNHO) return null;
        // só vale a pena reabrir se algo foi digitado
        return bruto.r.fornecedor || bruto.r.valor || bruto.r.descricao || bruto.r.numero ? bruto.r : null;
    } catch {
        return null;
    }
}

function apagarRascunho() {
    try {
        localStorage.removeItem(CHAVE_RASCUNHO);
    } catch {
        // nada a fazer
    }
}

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
    const [anexo, setAnexo] = useState<Anexo>(SEM_ANEXO);
    // valores recuperados do rascunho (null = formulário novo)
    const [rascunho, setRascunho] = useState<Rascunho | null>(null);
    const form = useRef<HTMLFormElement>(null);

    // a página recarregou (ex.: o celular fechou o navegador ao abrir a câmera): reabre com o que foi digitado
    useEffect(() => {
        const r = lerRascunho();
        if (!r) return;
        const d = r.documento && Object.hasOwn(DOCUMENTOS, r.documento) ? (r.documento as Documento) : 'nota';
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage só existe no navegador
        setRascunho(r);
        setDocumento(d);
        setPago(r.pago ? r.pago === 'sim' : d !== 'boleto');
        setVersao((v) => v + 1);
        m.abrir(true);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps -- só ao carregar a página

    // os botões Tipo / Já foi pago mudam campos escondidos: guarda o rascunho também
    useEffect(() => {
        if (m.aberto && form.current) guardarRascunho(form.current);
    }, [documento, pago, m.aberto]);

    const escolher = (d: Documento) => {
        setDocumento(d);
        setPago(d !== 'boleto');
    };
    const fechar = () => {
        apagarRascunho();
        setRascunho(null);
        m.fechar();
    };
    const valor = (c: keyof Rascunho, padrao?: string) => rascunho?.[c] ?? padrao;

    return (
        <>
            <button type="button" onClick={() => m.abrir(true)} className={className}>
                <Icone nome="file-text" tamanho={24} /> Lançar nota / boleto
            </button>
            <Modal aberto={m.aberto} aoFechar={fechar} titulo="Lançar compra" largura="max-w-[560px]">
                <form
                    ref={form}
                    key={versao}
                    className="modal-corpo"
                    onChange={(e) => guardarRascunho(e.currentTarget)}
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (anexo.preparando) return;
                        const fd = new FormData(e.currentTarget);
                        if (anexo.arquivo) fd.set('anexo', anexo.arquivo);
                        executar(
                            () => lancarCompra(fd),
                            () => {
                                setToken(novoToken());
                                setVersao((v) => v + 1);
                                setAnexo(SEM_ANEXO);
                                escolher('nota');
                                fechar();
                            },
                        );
                    }}
                >
                    {rascunho ? (
                        <p className="mb-4 rounded-2xl border-2 border-ambar-borda bg-ambar-claro p-3 text-sm font-semibold text-ambar-texto">
                            A página recarregou e recuperamos o que você tinha preenchido. Confira e escolha a foto de novo (de preferência em
                            &ldquo;Galeria / PDF&rdquo;).
                        </p>
                    ) : null}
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

                    <Campo rotulo="Fornecedor (de quem comprou)" name="fornecedor" maxLength={120} list="lista-fornecedores" autoComplete="off" required defaultValue={valor('fornecedor')} />
                    <datalist id="lista-fornecedores">
                        {fornecedores.map((f) => (
                            <option key={f} value={f} />
                        ))}
                    </datalist>
                    <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
                        <Campo rotulo="Número (opcional)" name="numero" maxLength={60} autoComplete="off" defaultValue={valor('numero')} />
                        <Campo rotulo="Data da compra" name="emissao" type="date" defaultValue={valor('emissao', hoje)} max={hoje} required />
                    </div>
                    <Campo rotulo="O que foi comprado (opcional)" name="descricao" maxLength={200} placeholder="Ex.: 10 caixas de cerveja, gelo" autoComplete="off" defaultValue={valor('descricao')} />
                    <CampoMoeda rotulo="Valor total" name="valor" required defaultValue={valor('valor')} />
                    <Campo rotulo={documento === 'boleto' ? 'Vencimento' : 'Vencimento (opcional)'} name="vencimento" type="date" required={documento === 'boleto' && !pago} defaultValue={valor('vencimento')} />

                    <span className="rotulo">Já foi pago?</span>
                    <div className="mt-1 mb-3 grid grid-cols-2 gap-2">
                        <button type="button" className="opcao min-h-12 text-[15px]" aria-pressed={pago} onClick={() => setPago(true)}>
                            Sim, já paguei
                        </button>
                        <button type="button" className="opcao min-h-12 text-[15px]" aria-pressed={!pago} onClick={() => setPago(false)}>
                            Não, falta pagar
                        </button>
                    </div>
                    {pago ? <Campo rotulo="Pago em" name="pago_em" type="date" defaultValue={valor('pago_em', hoje)} max={hoje} required /> : null}

                    <CampoAnexo
                        rotulo={`Foto ${documento === 'boleto' ? 'do boleto' : 'da nota'} (opcional)`}
                        anexo={anexo}
                        setAnexo={setAnexo}
                        antesDeAbrir={() => form.current && guardarRascunho(form.current)}
                    />

                    <button type="submit" disabled={pendente || anexo.preparando} aria-busy={pendente || undefined} className="btn btn-g btn-verde mt-2 w-full">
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

/** "Anexar foto" numa compra já lançada sem anexo. */
export function BotaoAnexarCompra({ compraId, descricao }: { compraId: number; descricao: string }) {
    const m = useModal();
    const [executar, pendente] = useAcao();
    const [anexo, setAnexo] = useState<Anexo>(SEM_ANEXO);
    const fechar = () => {
        setAnexo(SEM_ANEXO);
        m.fechar();
    };
    return (
        <>
            <button type="button" onClick={() => m.abrir(true)} className="toque inline-flex items-center gap-1 text-sm font-bold text-suave">
                <Icone nome="camera" tamanho={16} /> Anexar foto
            </button>
            <Modal aberto={m.aberto} aoFechar={fechar} titulo="Anexar foto" largura="max-w-[480px]">
                <form
                    className="modal-corpo"
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (!anexo.arquivo) return;
                        const fd = new FormData();
                        fd.set('anexo', anexo.arquivo);
                        executar(() => anexarCompra(compraId, fd), fechar);
                    }}
                >
                    <p className="mb-4 rounded-2xl border-2 border-linha bg-fundo p-3 text-center text-[15px] font-semibold">{descricao}</p>
                    <CampoAnexo rotulo="Foto ou PDF da nota/boleto" anexo={anexo} setAnexo={setAnexo} />
                    <button
                        type="submit"
                        disabled={pendente || anexo.preparando || !anexo.arquivo}
                        aria-busy={pendente || undefined}
                        className="btn btn-g btn-verde w-full"
                    >
                        <Icone nome="check" tamanho={22} /> Guardar anexo
                    </button>
                </form>
            </Modal>
        </>
    );
}
