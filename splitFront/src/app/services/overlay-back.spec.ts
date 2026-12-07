import { installOverlayBack, OVERLAY_STATE_KEY } from './overlay-back';

/** Un overlay finto: emette gli stessi eventi (bubbling) di quelli di Ionic. */
class FakeOverlay {
  readonly el: HTMLElement & { backdropDismiss?: boolean; dismiss: jest.Mock };
  canDismiss = true;

  constructor(private prefix = 'ionModal', backdropDismiss = true) {
    this.el = document.createElement('ion-modal') as unknown as typeof this.el;
    this.el.backdropDismiss = backdropDismiss;
    this.el.dismiss = jest.fn(async (_data?: unknown, role?: string) => {
      if (!this.canDismiss) return false;
      this.emit('WillDismiss', role);
      return true;
    });
    document.body.appendChild(this.el);
  }

  present() {
    this.emit('WillPresent');
  }

  /** Chiusura dall'interno dell'overlay (Annulla, Salva). */
  close(role = 'cancel') {
    return this.el.dismiss(undefined, role);
  }

  private emit(suffix: string, role?: string) {
    this.el.dispatchEvent(new CustomEvent(`${this.prefix}${suffix}`, { bubbles: true, detail: { role } }));
  }
}

/** Aspetta il prossimo popstate che arriva ai listener "normali" (il router). */
function popstatesSeenByRouter() {
  const seen: PopStateEvent[] = [];
  const listener = (event: PopStateEvent) => seen.push(event);
  window.addEventListener('popstate', listener);
  return { seen, stop: () => window.removeEventListener('popstate', listener) };
}

// jsdom fa partire popstate due setTimeout(0) dopo history.back(). Una catena
// di task segue l'ordine dei timer, non il tempo: un'attesa fissa (es. 20 ms)
// scadeva prima quando il primo avvio di Jest era lento.
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('installOverlayBack', () => {
  let uninstall: () => void;
  let router: ReturnType<typeof popstatesSeenByRouter>;
  let startLength: number;

  beforeEach(async () => {
    // Una pagina precedente, poi quella corrente (prima dell'installazione:
    // pushState nativo, senza voci in avanti rimaste dai test precedenti).
    history.replaceState({ navigationId: 0 }, '', '/prima');
    history.pushState({ navigationId: 1 }, '', '/');
    uninstall = installOverlayBack(window);
    router = popstatesSeenByRouter();
    startLength = history.length;
  });

  afterEach(async () => {
    uninstall();
    router.stop();
    document.body.innerHTML = '';
    await settle();
  });

  it('apre una voce di cronologia con lo stesso URL e lo stato del router', () => {
    const url = location.href;
    new FakeOverlay().present();

    expect(history.length).toBe(startLength + 1);
    expect(location.href).toBe(url);
    expect(history.state).toMatchObject({ navigationId: 1, [OVERLAY_STATE_KEY]: expect.any(Number) });
  });

  it('indietro chiude l\'overlay in cima con ruolo backdrop, senza arrivare al router', async () => {
    const modal = new FakeOverlay();
    modal.present();

    history.back();
    await settle();

    expect(modal.el.dismiss).toHaveBeenCalledWith(undefined, 'backdrop');
    expect(history.state).toEqual({ navigationId: 1 });
    expect(router.seen).toHaveLength(0);
  });

  it('dopo Annulla, un solo "indietro" arriva al router', async () => {
    const modal = new FakeOverlay();
    modal.present();

    await modal.close();
    await settle();
    // La voce resta, consumata: nessun history.back() alla chiusura.
    expect(history.state?.[OVERLAY_STATE_KEY]).toEqual(expect.any(Number));
    expect(router.seen).toHaveLength(0);

    history.back();
    await settle();
    // Il primo passo toglie la voce consumata, il secondo (fatto da
    // overlay-back) arriva al router.
    expect(router.seen).toHaveLength(1);
    expect(history.state).toEqual({ navigationId: 0 });
    expect(location.pathname).toBe('/prima');
  });

  it('dopo Salva, la navigazione prende il posto della voce consumata', async () => {
    const modal = new FakeOverlay();
    modal.present();
    await modal.close('created');
    // Il router naviga subito dopo la chiusura.
    history.pushState({ navigationId: 2 }, '', '/gruppo');
    await settle();

    expect(location.pathname).toBe('/gruppo');
    expect(history.length).toBe(startLength + 1);

    history.back();
    await settle();
    expect(router.seen).toHaveLength(1);
    expect(history.state).toEqual({ navigationId: 1 });
    expect(location.pathname).toBe('/');
  });

  it('riaperto dopo Annulla, l\'overlay riusa la voce consumata', async () => {
    const modal = new FakeOverlay();
    modal.present();
    await modal.close();
    modal.present();

    expect(history.length).toBe(startLength + 1);
    history.back();
    await settle();
    expect(modal.el.dismiss).toHaveBeenLastCalledWith(undefined, 'backdrop');
    expect(history.state).toEqual({ navigationId: 1 });
    expect(router.seen).toHaveLength(0);
  });

  it('Annulla sull\'overlay annidato, poi indietro chiude quello sotto', async () => {
    const form = new FakeOverlay();
    const picker = new FakeOverlay();
    form.present();
    picker.present();
    await picker.close();

    history.back();
    await settle();

    expect(form.el.dismiss).toHaveBeenCalledWith(undefined, 'backdrop');
    expect(router.seen).toHaveLength(0);
  });

  it('overlay annidati: indietro chiude solo quello in cima', async () => {
    const form = new FakeOverlay();
    const picker = new FakeOverlay();
    form.present();
    picker.present();

    history.back();
    await settle();

    expect(picker.el.dismiss).toHaveBeenCalledWith(undefined, 'backdrop');
    expect(form.el.dismiss).not.toHaveBeenCalled();
    expect(history.state?.[OVERLAY_STATE_KEY]).toEqual(expect.any(Number));

    history.back();
    await settle();
    expect(form.el.dismiss).toHaveBeenCalledWith(undefined, 'backdrop');
    expect(history.state).toEqual({ navigationId: 1 });
    expect(router.seen).toHaveLength(0);
  });

  it('copre anche alert, action sheet e popover', async () => {
    for (const prefix of ['ionAlert', 'ionActionSheet', 'ionPopover']) {
      const overlay = new FakeOverlay(prefix);
      overlay.present();
      history.back();
      await settle();
      expect(overlay.el.dismiss).toHaveBeenCalledWith(undefined, 'backdrop');
    }
    expect(router.seen).toHaveLength(0);
  });

  it('con backdropDismiss false l\'overlay resta e la voce torna', async () => {
    const alert = new FakeOverlay('ionAlert', false);
    alert.present();

    history.back();
    await settle();

    expect(alert.el.dismiss).not.toHaveBeenCalled();
    expect(history.state?.[OVERLAY_STATE_KEY]).toEqual(expect.any(Number));
    expect(router.seen).toHaveLength(0);
  });

  it('chiusura rifiutata (canDismiss): la voce torna', async () => {
    const modal = new FakeOverlay();
    modal.canDismiss = false;
    modal.present();

    history.back();
    await settle();

    expect(modal.el.dismiss).toHaveBeenCalled();
    expect(history.state?.[OVERLAY_STATE_KEY]).toEqual(expect.any(Number));

    expect(router.seen).toHaveLength(0);
  });

  it('navigazione con l\'overlay aperto: la voce della pagina nuova non si tocca', async () => {
    const modal = new FakeOverlay();
    modal.present();
    history.pushState({ navigationId: 2 }, '', '/altrove');

    await modal.close();
    history.pushState({ navigationId: 3 }, '', '/altrove-ancora');
    await settle();

    // La pagina /altrove non e' una voce dell'overlay: la navigazione dopo
    // la chiusura si aggiunge, non la sostituisce.
    history.back();
    await settle();
    expect(location.pathname).toBe('/altrove');
    expect(router.seen).toHaveLength(1);
  });

  it('disinstallato, rimette pushState e replaceState originali', () => {
    const before = History.prototype.pushState;
    uninstall();
    expect(history.pushState).toBe(before);
    expect(history.replaceState).toBe(History.prototype.replaceState);
    uninstall = () => undefined;
  });
});
