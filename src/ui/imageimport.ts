/**
 * Imagem como matriz: soltar uma imagem no Fourier (ou Arquivo ▸ Importar imagem) cria uma matriz
 * com os valores dos pixels, uma linha da matriz por linha da imagem e uma coluna por coluna, e o
 * mapa de cor dela. PNG e TIFF são lidos com todos os bits; JPEG, BMP, GIF
 * e WebP, pelo navegador. Análise ▸ Perfil do mapa de cor tira cortes de qualquer mapa, com ajuste
 * de feixe gaussiano se pedido.
 */
import type { App } from '../app';
import { buildGrid, colorTable, type MapGrid } from '../core/colormap';
import { modelById } from '../core/fit/models';
import { nonlinearFit } from '../core/fit/nonlinear';
import type { FitResult } from '../core/fit/result';
import {
  autoBin, bin, decodeImage, FALSE_COLOR, fromRgba, gridPeak, gridProfile, imageKind, intensity, looksFalseColor,
  saturatedCount, type ImageKind, type IntensityMode, type Matrix, type Raster,
} from '../core/image';
import { newMatrixSheet, type MatrixItem, type MatrixSheet } from '../core/matrix';
import { newColumn, uid, uniqueName, type GraphItem, type ReportTable, type Sheet } from '../core/project';
import { defaultSeries, newColorMap, newGraph } from '../plot/model';
import { showError } from '../platform';
import { formDialog, type Field, type Values } from './dialogs';
import { currentLang, _t } from '../core/i18n';

/**
 * Tamanho sugerido da matriz: o projeto guarda cada valor (1 milhão de pontos dá um .fpj de uns
 * 10 MB), então imagens maiores vêm com média de blocos; o usuário pode mudar.
 */
const MAX_POINTS = 1_000_000;

const MIME: Record<ImageKind, string> = { png: 'image/png', jpeg: 'image/jpeg', tiff: 'image/tiff', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp' };
const FORMAT: Record<ImageKind, string> = { png: 'PNG', jpeg: 'JPEG', tiff: 'TIFF', bmp: 'BMP', gif: 'GIF', webp: 'WebP' };

/** Decodifica pelo navegador (8 bits por canal), sem gerenciamento de cor nem alfa pré-multiplicado. */
async function decodeInBrowser(bytes: Uint8Array, kind: ImageKind): Promise<Raster> {
  const blob = new Blob([bytes as BlobPart], { type: MIME[kind] });
  let source: CanvasImageSource & { width: number; height: number };
  try {
    source = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      source = img;
    } catch {
      throw new Error(kind === 'tiff' ? _t('este TIFF usa um recurso que o Fourier ainda não lê') : _t('o formato da imagem não foi reconhecido'));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const w = source.width, h = source.height;
  if (w * h > 50_000_000) throw new Error(_t('a imagem tem {0} × {1} pixels; o limite é de 50 milhões', w, h));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0);
  return fromRgba(ctx.getImageData(0, 0, w, h).data, w, h, FORMAT[kind]);
}

/** A imagem dos bytes: PNG e TIFF lidos aqui (com 16 bits); o resto, ou o que falhar, pelo navegador. */
export async function readImage(bytes: Uint8Array): Promise<Raster> {
  const kind = imageKind(bytes);
  if (!kind) throw new Error(_t('o arquivo não é uma imagem conhecida'));
  try {
    const r = await decodeImage(bytes);
    if (r) return r;
  } catch (e) {
    // PNG estranho: o navegador ainda pode ler (com 8 bits); TIFF que não lemos, o navegador tenta
    try { return await decodeInBrowser(bytes, kind); } catch { throw e; }
  }
  return decodeInBrowser(bytes, kind);
}

// ---------------------------------------------------------------- diálogo de importação

type ValueMode = IntensityMode | 'rgb';

const MODE_LABEL: [ValueMode, string][] = [
  ['lum', _t('Luminância (0,299 R + 0,587 G + 0,114 B)')],
  ['mean', _t('Média dos canais ((R + G + B)/3)')],
  ['r', _t('Só o vermelho (R)')],
  ['g', _t('Só o verde (G)')],
  ['b', _t('Só o azul (B)')],
  ['rgb', _t('Luminância, R, G e B, cada um numa aba')],
  ['palette', _t('Falsa cor: posição da cor na paleta')],
];

const intensityMode = (img: Raster, v: Values): IntensityMode => (img.channels === 1 || v.mode === 'rgb' ? 'lum' : (v.mode as IntensityMode));
const blockOf = (v: Values) => Math.max(1, Math.round((v.bin as number | null) ?? 1));

/** Imagem pequena (só para a prévia): amostra por vizinho mais próximo. */
function thumbnail(img: Raster, maxW: number, maxH: number): Raster {
  const f = Math.min(1, maxW / img.width, maxH / img.height);
  const w = Math.max(1, Math.round(img.width * f)), h = Math.max(1, Math.round(img.height * f));
  const ch = img.channels, data = new Float32Array(w * h * ch);
  for (let r = 0; r < h; r++) {
    const sr = Math.min(img.height - 1, Math.floor((r + 0.5) / f));
    for (let c = 0; c < w; c++) {
      const sc = Math.min(img.width - 1, Math.floor((c + 0.5) / f));
      for (let k = 0; k < ch; k++) data[(r * w + c) * ch + k] = img.data[(sr * img.width + sc) * ch + k];
    }
  }
  return { ...img, width: w, height: h, data };
}

/** Prévia dos valores (paleta viridis) e a legenda com o tamanho da matriz. */
function previewBox(img: Raster): { box: HTMLElement; update(v: Values): void } {
  const box = document.createElement('div');
  box.className = 'image-preview';
  const canvas = document.createElement('canvas');
  const caption = document.createElement('p');
  caption.className = 'form-note';
  box.append(canvas, caption);
  const t = thumbnail(img, 360, 220);
  canvas.width = t.width; canvas.height = t.height;
  const ctx = canvas.getContext('2d')!;
  const table = colorTable('viridis', 0);
  let lastKey = '';
  return {
    box,
    update(v) {
      const mode = intensityMode(img, v);
      const key = [mode, v.palette, v.linear].join(' ');
      if (key !== lastKey) {
        lastKey = key;
        const { values } = intensity(t, { mode, palette: String(v.palette), linear: !!v.linear });
        let lo = Infinity, hi = -Infinity;
        for (const x of values) { if (x < lo) lo = x; if (x > hi) hi = x; }
        const pixels = ctx.createImageData(t.width, t.height);
        for (let i = 0; i < values.length; i++) {
          const k = hi > lo ? Math.min(table.length - 1, Math.floor(((values[i] - lo) / (hi - lo)) * table.length)) : 0;
          pixels.data.set([...table[k], 255], 4 * i);
        }
        ctx.putImageData(pixels, 0, 0);
      }
      const k = blockOf(v);
      const nx = Math.ceil(img.width / k), ny = Math.ceil(img.height / k);
      caption.textContent = _t('Matriz de {0} linhas × {1} colunas{2}', ny, nx, v.mode === 'rgb' && img.channels === 3 ? _t(' em cada aba') : '') +
        (nx * ny > MAX_POINTS * 2 ? _t('. É muita coisa: o projeto fica pesado para salvar e abrir; aumente os pixels por ponto.') : '.');
    },
  };
}

/** Pergunta o que vira valor e cria a matriz da imagem e, se pedido, o mapa de cor dela. */
export async function importImage(app: App, name: string, bytes: Uint8Array): Promise<void> {
  const img = await readImage(bytes);
  const color = img.channels === 3;
  const falseColor = looksFalseColor(img);
  const desc = _t('{0}: {1} × {2} pixels, {3}, {4} de {5} bits.', name, img.width, img.height, color ? _t('colorida (RGB)') : _t('em tons de cinza'), img.format, img.bits) +
    (falseColor ? _t(' Parece uma imagem em falsa cor (escala de cores de um programa): o valor pode sair da posição da cor na paleta, o que só é proporcional à grandeza original se a escala do programa for linear.') : '');
  const fields: Field[] = [{ kind: 'note', label: desc }];
  if (color) {
    fields.push(
      { kind: 'select', key: 'mode', label: _t('Valores'), value: falseColor ? 'palette' : 'lum', options: MODE_LABEL },
      { kind: 'select', key: 'palette', label: _t('Paleta (na falsa cor)'), value: 'beam', options: Object.entries(FALSE_COLOR).map(([k, p]) => [k, p.label]) },
    );
  }
  fields.push(
    { kind: 'check', key: 'linear', label: _t('Desfazer a correção gama do sRGB (valores proporcionais à luz)'), value: false },
    { kind: 'number', key: 'bin', label: _t('Pixels por ponto (média k × k)'), value: autoBin(img.width, img.height, MAX_POINTS), hint: _t('1 = todos os pixels') },
    { kind: 'check', key: 'map', label: _t('Criar o mapa de cor da matriz'), value: true },
  );
  const preview = previewBox(img);
  const v = await formDialog(_t('Importar imagem como matriz'), fields, {
    ok: _t('Importar'),
    extra: preview.box,
    onChange: (vv) => preview.update(vv),
    remember: { id: 'image', keys: ['linear', 'map'] },
    validate: (vv) => {
      const b = vv.bin as number | null;
      if (b !== null && !(Number.isInteger(b) && b >= 1)) return _t('Pixels por ponto: um inteiro, 1 ou mais.');
      return null;
    },
  });
  if (!v) return;
  fillFromImage(app, name, img, v);
}

/** Nome curto da aba, pelo que os valores são. */
const TAB_NAME: Record<IntensityMode, string> = { lum: _t('Luminância'), mean: _t('Média'), r: 'R', g: 'G', b: 'B', palette: _t('Paleta') };

function fillFromImage(app: App, name: string, img: Raster, v: Values): void {
  const k = blockOf(v);
  const mode = intensityMode(img, v);
  const linear = !!v.linear;
  const matrixOf = (md: IntensityMode) => bin({ width: img.width, height: img.height, values: intensity(img, { mode: md, palette: String(v.palette), linear }).values }, k);
  const base = name.replace(/\.[^.]+$/, '');
  const how = img.channels === 1 ? _t('valor do pixel') : mode === 'palette'
    ? _t('posição da cor na paleta “{0}” (0 a 1)', FALSE_COLOR[String(v.palette)]?.label ?? '')
    : MODE_LABEL.find(([q]) => q === mode)![1].toLowerCase();
  const about = _t('De {0} ({1} × {2} px, {3} de {4} bits): {5}{6}{7}.', name, img.width, img.height, img.format, img.bits, how, linear ? _t(', sem a correção gama') : '', k > 1 ? _t(', média de blocos {0} × {1}', k, k) : '');

  app.beginChange();
  const m = matrixOf(mode);
  // coordenadas em pixels da imagem: o centro de cada bloco; y cresce de baixo para cima
  const x1 = (k - 1) / 2, y1 = img.height - 1 - ((m.height - 1) * k + (k - 1) / 2);
  const tab = (label: string, mat: Matrix, longName: string, comment: string): MatrixSheet => {
    const t = newMatrixSheet(uid(app.project, 'n'), label, mat.height, mat.width, mat.values);
    // precisão simples: com 7 algarismos, 0,975275 não vira 0,9752749801
    t.values.forEach((q, i) => { if (!Number.isInteger(q)) t.values[i] = Number(q.toPrecision(7)); });
    Object.assign(t, { x1, x2: x1 + (mat.width - 1) * k, y1, y2: y1 + (mat.height - 1) * k, xyUnits: 'px', longName, comment });
    return t;
  };
  const rgb = v.mode === 'rgb' && img.channels === 3;
  const first = img.channels === 1 ? _t('Valor') : rgb ? 'I' : TAB_NAME[mode];
  const title = img.channels === 1 ? _t('Valor') : mode === 'palette' ? _t('Intensidade (paleta)') : mode === 'lum' ? _t('Luminância') : TAB_NAME[mode];
  const sheets = [tab(first, m, title, about)];
  if (rgb) {
    for (const ch of ['R', 'G', 'B'] as const) {
      sheets.push(tab(ch, matrixOf(ch.toLowerCase() as IntensityMode), ch, _t('Canal {0} de {1}{2}.', ch, name, k > 1 ? _t(', média de blocos {0} × {1}', k, k) : '')));
    }
  }
  const mx: MatrixItem = { kind: 'matrix', id: uid(app.project, 'm'), name: uniqueName(app.project, base), sheets };
  app.add(mx);
  app.changed();
  if (v.map) {
    // o mapa vem na frente; a matriz fica aberta logo atrás
    const map = { ...newColorMap({ sheet: mx.id, x: '', y: '', z: '' }), matrix: { sheet: sheets[0].id }, palette: 'viridis' as const, smooth: false };
    const g = app.matrixMapGraph(mx, sheets[0], map);
    app.add(g);
    app.changed();
  }

  const sat = mode === 'palette' ? countAbove(m.values, 0.995) : saturatedCount(img);
  const warn = sat ? _t('; atenção: {0} {1} no valor máximo{2}', sat.toLocaleString(currentLang() === 'pt' ? 'pt-BR' : 'en-US'), sat === 1 ? 'pixel' : 'pixels', mode === 'palette' ? _t(' da paleta') : '') : '';
  app.status(_t('{0}: matriz de {1} linhas × {2} colunas{3}', name, m.height, m.width, warn));
}

const countAbove = (v: Float32Array, t: number) => { let c = 0; for (const x of v) if (x >= t) c++; return c; };

// ---------------------------------------------------------------- perfis

interface ProfileOptions {
  /** Coordenadas por onde passam o corte vertical (x) e o horizontal (y). */
  x: number;
  y: number;
  /** Linhas vizinhas na média. */
  band: number;
  dir: 'both' | 'h' | 'v';
  fit: boolean;
  units: string;
  label: string;
}

const fmt = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(4) : String(+v.toPrecision(6)));

/**
 * Planilha dos perfis (posição e intensidade de cada direção), o gráfico deles e, com `fit`, o
 * ajuste de feixe gaussiano: curvas no gráfico e um relatório com o raio w de cada direção.
 */
function addProfiles(app: App, source: string, grid: MapGrid, o: ProfileOptions): void {
  const dirs = o.dir === 'both' ? (['h', 'v'] as const) : [o.dir];
  const profs = dirs.map((d) => ({ d, ...gridProfile(grid, d, d === 'h' ? o.y : o.x, o.band) }));
  const u = o.units;
  const sheet: Sheet = { kind: 'sheet', id: uid(app.project, 's'), name: uniqueName(app.project, _t('Perfis {0}', o.label)), columns: [], source };
  const pairs = profs.map((p) => {
    const posName = p.d === 'h' ? 'x' : 'y', other = p.d === 'h' ? 'y' : 'x';
    const xc = newColumn(app.project, sheet, 'X', p.pos);
    Object.assign(xc, { longName: posName, units: u });
    sheet.columns.push(xc);
    const yc = newColumn(app.project, sheet, 'Y', p.val);
    Object.assign(yc, {
      longName: p.d === 'h' ? _t('Horizontal') : _t('Vertical'),
      comment: _t('Corte {0} em {1} = {2}{3}{4}.', p.d === 'h' ? 'horizontal' : 'vertical', other, fmt(p.at), u ? ` ${u}` : '', o.band > 1 ? _t(', média de {0} linhas', o.band) : ''),
    });
    sheet.columns.push(yc);
    return { ...p, xc, yc };
  });
  app.add(sheet, false);

  const g = newGraph(uid(app.project, 'l'));
  const l = g.layers[0];
  l.xAxis.title = u ? _t('Posição ({0})', u) : _t('Posição');
  l.yAxis.title = _t('Intensidade');
  const rows: (string | number)[][] = [];
  const fits: FitResult[] = [];
  pairs.forEach((p, k) => {
    const s = defaultSeries(uid(app.project, 'r'), `${p.yc.longName} (${p.d === 'h' ? 'y' : 'x'} = ${fmt(p.at)}${u ? ` ${u}` : ''})`, 'scatter', k);
    s.ref = { sheet: sheet.id, x: p.xc.id, y: p.yc.id };
    s.symbolSize = 5;
    l.series.push(s);
    if (!o.fit) return;
    const x = Float64Array.from(p.pos.filter((_, i) => Number.isFinite(p.val[i])));
    const y = Float64Array.from(p.val.filter(Number.isFinite));
    try {
      const m = modelById('beam')!;
      const f = nonlinearFit(m, x, y, m.guess(x, y));
      fits.push(f);
      const fs = defaultSeries(uid(app.project, 'r'), _t('Ajuste {0}', p.d === 'h' ? 'horizontal' : 'vertical'), 'line', k);
      fs.color = s.color;
      fs.lineWidth = 2;
      const x0 = x[0], x1 = x[x.length - 1];
      const xs = Array.from({ length: 600 }, (_, i) => x0 + ((x1 - x0) * i) / 599);
      fs.data = { x: xs, y: xs.map((t) => f.evaluate(t)) };
      l.series.push(fs);
      const par = (n: string) => f.params.find((q) => q.name === n)!;
      const w = par('w'), xc = par('xc');
      rows.push([p.d === 'h' ? _t('Horizontal (x)') : _t('Vertical (y)'), Math.abs(w.value), w.error, 2 * Math.abs(w.value), 2 * w.error, xc.value, xc.error, f.r2]);
    } catch (e) {
      rows.push([p.d === 'h' ? _t('Horizontal (x)') : _t('Vertical (y)'), _t('ajuste falhou: {0}', (e as Error).message), '', '', '', '', '', '']);
    }
  });
  l.legend.show = true;
  app.styleNewGraph(g);
  const item: GraphItem = { kind: 'graph', id: uid(app.project, 'g'), name: uniqueName(app.project, _t('Gráfico perfis {0}', o.label)), graph: g };
  app.add(item);

  const cuts = pairs.map((p) => `${p.d === 'h' ? _t('horizontal em y') : _t('vertical em x')} = ${fmt(p.at)}${u ? ` ${u}` : ''}`).join('; ');
  const notes = [_t('Cortes: {0}{1}.', cuts, o.band > 1 ? _t('; média de {0} linhas vizinhas', o.band) : '')];
  if (o.fit) {
    notes.unshift(_t('Ajuste de feixe gaussiano a cada perfil: I = y0 + A·exp(−2(x − xc)²/w²), com w o raio em 1/e² da intensidade (a cintura, se a foto foi tirada no foco).'));
    if (fits.some((f) => f.message)) notes.push(_t('Atenção: {0}.', fits.find((f) => f.message)!.message));
  }
  const unit = u ? ` (${u})` : '';
  const tables: ReportTable[] = o.fit ? [{
    title: _t('Raio do feixe'),
    header: [_t('Perfil##profile'), `w${unit}`, 'erro', `2w${unit}`, 'erro', _t('centro{0}', unit), 'erro', 'R²'],
    rows,
  }] : [];
  // só o ajuste tem o que relatar; sem ele, fica o gráfico na frente
  if (o.fit) app.addReport({ title: _t('Perfil do feixe — {0}', o.label), notes, tables, source: item.id }, _t('Perfil##profile'), true);
  else app.current = item.id;
}

/** Mapa de cor do gráfico em foco (camada `li`, ou a primeira com mapa), a grade e de onde vêm os dados. */
function mapOfGraph(app: App, li?: number): { source: string; grid: MapGrid; units: string; label: string } | null {
  const gi = app.graphItem;
  const layers = gi ? gi.graph.layers : [];
  const layer = li !== undefined && layers[li]?.map ? layers[li] : layers.find((l) => l.map);
  const m = layer?.map;
  if (!gi || !layer || !m) return null;
  const src = app.project.items.find((i) => i.id === m.ref.sheet && (i.kind === 'sheet' || i.kind === 'matrix'));
  const d = app.resolver().map?.(m);
  if (!src || !d) return null;
  try {
    const grid = d.grid ?? buildGrid(d.x, d.y, d.z);
    // a unidade: a de x e y da matriz, a da coluna X, ou a que estiver entre parênteses no título do eixo X
    const tab = src.kind === 'matrix' ? src.sheets.find((t) => t.id === m.matrix?.sheet) ?? src.sheets[0] : null;
    const xcol = src.kind === 'sheet' ? src.columns.find((c) => c.id === m.ref.x) : undefined;
    const units = tab?.xyUnits || xcol?.units || /\(([^()]+)\)\s*$/.exec(layer.xAxis.title)?.[1] || '';
    const label = tab && src.kind === 'matrix' && src.sheets.length > 1 ? `${src.name} ${tab.name}` : src.name;
    return { source: src.id, grid, units, label };
  } catch {
    return null;
  }
}

/**
 * Perfis de um mapa de cor: pelo máximo, ou pelo ponto dado (o clique do menu do gráfico). Com uma
 * planilha X, Y, Z em foco, serve o primeiro mapa feito dela.
 */
export async function profileCommand(app: App, li?: number, at?: { x: number; y: number }): Promise<void> {
  const target = mapOfGraph(app, li);
  if (!target) {
    void showError(_t('Abra um gráfico de mapa de cor (por exemplo, de uma imagem importada) para tirar o perfil.'));
    return;
  }
  const peak = gridPeak(target.grid);
  // o ponto clicado vai para o ponto da grade mais próximo (é por ele que o corte passa)
  const snap = (c: Float64Array, v: number) => c.reduce((b, q) => (Math.abs(q - v) < Math.abs(b - v) ? q : b), c[0]);
  const p = at ? { x: snap(target.grid.x, at.x), y: snap(target.grid.y, at.y) } : { x: peak.x, y: peak.y };
  const u = target.units ? ` (${target.units})` : '';
  const v = await formDialog(_t('Perfil do mapa de cor'), [
    { kind: 'select', key: 'dir', label: _t('Cortes'), value: 'both', options: [['both', _t('Horizontal e vertical')], ['h', _t('Só horizontal')], ['v', _t('Só vertical')]] },
    { kind: 'number', key: 'y', label: _t('Horizontal em y ={0}', u), value: p.y },
    { kind: 'number', key: 'x', label: _t('Vertical em x ={0}', u), value: p.x },
    { kind: 'note', label: _t('{0}: x = {1}, y = {2}.{3} Cada corte passa pela linha da grade mais próxima.', at ? _t('O ponto clicado') : _t('O máximo do mapa (suavizado)'), fmt(p.x), fmt(p.y), at ? _t(' O máximo está em x = {0}, y = {1}.', fmt(peak.x), fmt(peak.y)) : '') },
    { kind: 'number', key: 'band', label: _t('Linhas na média'), value: 1, hint: _t('mais linhas, menos ruído') },
    { kind: 'check', key: 'fit', label: _t('Ajustar feixe gaussiano a cada corte (raio w em 1/e²)'), value: false },
  ], {
    remember: { id: 'profile', keys: ['dir', 'band', 'fit'] },
    validate: (vv) => {
      const b = vv.band as number | null;
      if (b !== null && !(Number.isInteger(b) && b >= 1)) return _t('Linhas na média: um inteiro, 1 ou mais.');
      if (vv.x === null || vv.y === null) return _t('Informe a posição dos cortes.');
      return null;
    },
  });
  if (!v) return;
  app.beginChange();
  addProfiles(app, target.source, target.grid, {
    x: v.x as number, y: v.y as number, band: (v.band as number | null) ?? 1, dir: v.dir as ProfileOptions['dir'], fit: !!v.fit, units: target.units, label: target.label,
  });
  app.changed();
}
