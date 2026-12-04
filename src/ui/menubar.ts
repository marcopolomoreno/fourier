/**
 * Barra de menus desenhada na página, para onde não há o menu nativo do macOS (Windows e
 * navegador). Clicar não tira o foco de onde ele está: os comandos agem sobre a seleção atual.
 * Teclado: F10 abre; setas, Enter e Esc navegam.
 */
export interface BarItem { label: string; shortcut?: string; action: () => void }
/** `null` é um separador. */
export interface BarMenu { title: string; entries: (BarItem | null)[] }

export function menuBar(menus: BarMenu[]): HTMLElement {
  const bar = document.createElement('nav');
  bar.id = 'menubar';
  bar.setAttribute('role', 'menubar');
  let open: { index: number; box: HTMLElement; buttons: HTMLButtonElement[]; on: number; life: AbortController } | null = null;

  const titles = menus.map((m, index) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bar-title';
    b.textContent = m.title;
    b.setAttribute('role', 'menuitem');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.button !== 0) return;
      if (open?.index === index) close(); else show(index);
    });
    // Enter ou espaço com o foco no título (um clique de mouse tem detail > 0 e já foi tratado)
    b.addEventListener('click', (e) => { if (e.detail === 0) { show(index); highlight(0); } });
    b.addEventListener('mouseenter', () => { if (open && open.index !== index) show(index); });
    bar.append(b);
    return b;
  });

  function close(): void {
    if (!open) return;
    open.life.abort();
    open.box.remove();
    titles[open.index].classList.remove('on');
    titles[open.index].setAttribute('aria-expanded', 'false');
    open = null;
  }

  function highlight(i: number): void {
    if (!open) return;
    const n = open.buttons.length;
    open.buttons[open.on]?.classList.remove('on');
    open.on = ((i % n) + n) % n;
    open.buttons[open.on].classList.add('on');
    open.buttons[open.on].scrollIntoView({ block: 'nearest' });
  }

  function show(index: number): void {
    close();
    const box = document.createElement('div');
    box.className = 'bar-menu';
    box.setAttribute('role', 'menu');
    box.addEventListener('mousedown', (e) => e.preventDefault());
    const buttons: HTMLButtonElement[] = [];
    for (const it of menus[index].entries) {
      if (!it) { box.append(Object.assign(document.createElement('div'), { className: 'ctx-sep' })); continue; }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bar-item';
      b.setAttribute('role', 'menuitem');
      b.append(Object.assign(document.createElement('span'), { textContent: it.label }));
      if (it.shortcut) b.append(Object.assign(document.createElement('span'), { className: 'bar-key', textContent: it.shortcut }));
      const i = buttons.length;
      b.addEventListener('mousemove', () => { if (open?.on !== i) highlight(i); });
      b.addEventListener('click', () => { close(); it.action(); });
      buttons.push(b);
      box.append(b);
    }
    const title = titles[index];
    title.classList.add('on');
    title.setAttribute('aria-expanded', 'true');
    document.body.append(box);
    const r = title.getBoundingClientRect();
    box.style.top = `${r.bottom + 1}px`;
    box.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - box.offsetWidth - 4))}px`;
    box.style.maxHeight = `${window.innerHeight - r.bottom - 6}px`;
    const life = new AbortController();
    open = { index, box, buttons, on: -1, life };

    const opts = { capture: true, signal: life.signal };
    window.addEventListener('mousedown', (e) => { if (!(e.target instanceof Node) || !(box.contains(e.target) || bar.contains(e.target))) close(); }, opts);
    window.addEventListener('keydown', (e) => {
      if (!open) return;
      if (e.metaKey || e.ctrlKey) { close(); return; } // um atalho segue o caminho dele
      const step: Record<string, () => void> = {
        Escape: close,
        ArrowDown: () => highlight(open!.on + 1),
        ArrowUp: () => highlight(open!.on < 0 ? -1 : open!.on - 1),
        ArrowRight: () => { show((index + 1) % menus.length); highlight(0); },
        ArrowLeft: () => { show((index + menus.length - 1) % menus.length); highlight(0); },
        Enter: () => open!.buttons[open!.on]?.click(),
      };
      // com o menu aberto, as outras teclas não chegam à planilha
      if (e.key === 'Tab') { close(); return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      step[e.key]?.();
    }, opts);
    window.addEventListener('blur', close, { signal: life.signal });
    window.addEventListener('resize', close, { signal: life.signal });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F10' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (open) close(); else { show(0); highlight(0); }
  });

  return bar;
}
