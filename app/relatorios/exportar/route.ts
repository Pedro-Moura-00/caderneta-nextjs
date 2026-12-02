import type { NextRequest } from 'next/server';
import { usuarioAtual } from '@/lib/auth';
import { rotuloForma } from '@/lib/config';
import { linhasExportacao } from '@/lib/dados';
import { diaDe, horaDe } from '@/lib/formato';
import { lerPeriodo } from '../periodo';

/** Campo CSV: entre aspas quando tem separador, aspas, espaço ou quebra de linha. */
function campo(v: string): string {
    return /[;"\s]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

const num = (v: number | null) => (v === null ? '' : v.toFixed(2).replace('.', ','));

/** Planilha CSV do período (separador ";", decimais com vírgula, BOM para o Excel ler acentos). */
export async function GET(req: NextRequest) {
    if (!(await usuarioAtual())) return new Response('Entre na Caderneta para exportar.', { status: 401 });
    const q = req.nextUrl.searchParams;
    const { de, ate } = lerPeriodo({ p: q.get('p'), de: q.get('de'), ate: q.get('ate') }, diaDe(new Date()));

    const linhas = [['Data', 'Hora', 'Tipo', 'Cliente / Fornecedor', 'Descrição', 'Categoria', 'Qtd', 'Preço unitário', 'Valor', 'Forma', 'Situação', 'Usuário']];
    // somados em centavos para não acumular erro
    let recebidoCentavos = 0; // pagamentos não estornados
    let gastoCentavos = 0; // compras não canceladas (pagas ou a pagar), como na tela Compras
    for (const l of await linhasExportacao(de, ate)) {
        const centavos = Math.round((l.valor ?? 0) * 100);
        if (l.origem === 'pagamento' && l.situacao === '') recebidoCentavos += centavos;
        if (l.origem === 'compra' && l.situacao !== 'cancelada') gastoCentavos += centavos;
        const dia = diaDe(l.data_hora);
        linhas.push([
            `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`,
            l.origem === 'compra' ? '' : horaDe(l.data_hora),
            l.tipo,
            l.cliente ?? '',
            l.descricao,
            l.categoria ?? '',
            l.quantidade === null ? '' : String(l.quantidade),
            num(l.preco_unitario),
            num(l.valor),
            l.forma ? rotuloForma(l.forma) : '',
            l.situacao,
            l.usuario ?? '',
        ]);
    }
    // linha em branco + totais, com o valor na coluna "Valor"
    const total = (rotulo: string, centavos: number) => [rotulo, '', '', '', '', '', '', '', num(centavos / 100), '', '', ''];
    const resultado = recebidoCentavos - gastoCentavos;
    linhas.push(
        [],
        total('Total recebido', recebidoCentavos),
        total('Total gasto em compras', gastoCentavos),
        total(resultado >= 0 ? 'Sobrou no período' : 'Faltou no período', Math.abs(resultado)),
    );
    const csv = '﻿' + linhas.map((l) => l.map(campo).join(';')).join('\n') + '\n';

    return new Response(csv, {
        headers: {
            'Content-Type': 'text/csv; charset=UTF-8',
            'Content-Disposition': `attachment; filename="caderneta_${de}_a_${ate}.csv"`,
        },
    });
}
