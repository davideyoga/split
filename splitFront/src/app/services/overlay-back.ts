/**
 * Tasto indietro con un overlay aperto (modale, alert, action sheet, popover).
 *
 * Nel browser e nella PWA Ionic non lega gli overlay alla cronologia: con una
 * modale aperta, "indietro" cambiava la pagina sotto (o usciva dall'app, se
 * era la prima voce della cronologia) e la modale restava sopra. Il tasto
 * hardware dell'app nativa passa invece da `ionBackButton`, che Ionic gestisce
 * da solo chiudendo l'overlay.
 *
 * Come funziona:
 * - all'apertura di un overlay si aggiunge una voce di cronologia con lo
 *   stesso URL, marcata con `OVERLAY_STATE_KEY`;
 * - "indietro" toglie quella voce: si chiude l'overlay in cima, con ruolo
 *   `backdrop` come fa Ionic col tasto hardware (i chiamanti lo trattano come
 *   un annullamento), e il router non vede nulla;
 * - se l'overlay si chiude in un altro modo (Annulla, Salva, Esc, tocco fuori)
 *   la sua voce **resta, "consumata"**:
 *   - la navigazione successiva (es. "Crea gruppo" apre il gruppo) la
 *     sostituisce: il suo `pushState` diventa un `replaceState`;
 *   - se invece l'utente preme indietro, il primo passo la toglie (stesso
 *     URL, nessun effetto visibile), quindi qui si fa subito un secondo
 *     "indietro", che arriva al router.
 *
 * Perche' non un `history.back()` alla chiusura: in Chrome il `pushState` di
 * una navigazione partita subito dopo (es. "Crea gruppo") arrivava prima del
 * "back", che poi tornava indietro dalla pagina nuova (verificato con l'e2e
 * `back-button.spec.ts`). Per riconoscere la navigazione bisogna vedere le sue
 * chiamate, quindi qui si avvolgono `history.pushState` e `replaceState`.
 *
 * Va installato **prima** del bootstrap di Angular (main.ts): il router ascolta
 * `popstate` sulla stessa finestra, e i `popstate` gestiti qui non devono
 * arrivargli, altrimenti navigherebbe (anche solo per segnare la prossima
 * transizione come "indietro").
 */

export const OVERLAY_STATE_KEY = 'splitOverlay';

// I toast e i loading non si chiudono col tasto indietro (anche Ionic li
// esclude); ion-picker-legacy non e' usato.
const OVERLAY_EVENTS = ['ionModal', 'ionAlert', 'ionActionSheet', 'ionPopover'];

interface OverlayElement extends HTMLElement {
  backdropDismiss?: boolean;
  dismiss(data?: unknown, role?: string): Promise<boolean>;
}

interface Entry {
  el: OverlayElement;
  id: number;
}

export function installOverlayBack(win: Window = window): () => void {
  const history = win.history;
  const nativePush = history.pushState;
  const nativeReplace = history.replaceState;
  const push = (state: unknown, url?: string | URL | null) => nativePush.call(history, state, '', url);
  const replace = (state: unknown, url?: string | URL | null) => nativeReplace.call(history, state, '', url);

  const stack: Entry[] = [];
  let nextId = 1;
  // Overlay che si stanno chiudendo perche' l'utente ha premuto indietro: la
  // loro voce di cronologia non c'e' piu'.
  const closingByBack = new Set<OverlayElement>();

  const markedId = (): number | undefined => {
    const state = history.state as Record<string, unknown> | null;
    const id = state?.[OVERLAY_STATE_KEY];
    return typeof id === 'number' ? id : undefined;
  };

  // La voce corrente e' di un overlay gia' chiuso. Vero anche all'avvio se la
  // pagina e' stata ricaricata con un overlay aperto.
  let currentIsSpent = markedId() !== undefined;
  // Il prossimo popstate viene dal secondo "indietro" fatto qui: va al router.
  let forwardNextPop = false;

  const pushEntry = (id: number) => {
    // Si conserva lo stato del router (navigationId, ɵrouterPageId).
    const state = { ...((history.state as object | null) ?? {}), [OVERLAY_STATE_KEY]: id };
    if (currentIsSpent) replace(state);
    else push(state);
    currentIsSpent = false;
  };

  history.pushState = function (state: unknown, title: string, url?: string | URL | null) {
    if (currentIsSpent) nativeReplace.call(history, state, title, url);
    else nativePush.call(history, state, title, url);
    currentIsSpent = false;
  };
  history.replaceState = function (state: unknown, title: string, url?: string | URL | null) {
    nativeReplace.call(history, state, title, url);
    currentIsSpent = false;
  };

  const onPresent = (event: Event) => {
    const el = event.target as OverlayElement;
    if (stack.some((entry) => entry.el === el)) return;
    const entry = { el, id: nextId++ };
    stack.push(entry);
    pushEntry(entry.id);
  };

  const onWillDismiss = (event: Event) => {
    const el = event.target as OverlayElement;
    const index = stack.findIndex((entry) => entry.el === el);
    if (index < 0) return;
    const [entry] = stack.splice(index, 1);
    if (closingByBack.delete(el)) return;
    if (markedId() === entry.id) currentIsSpent = true;
  };

  const onPopState = (event: PopStateEvent) => {
    if (forwardNextPop) {
      forwardNextPop = false;
      currentIsSpent = markedId() !== undefined;
      return;
    }

    const leftSpent = currentIsSpent;
    currentIsSpent = false;
    const landedOn = markedId();
    const top = stack[stack.length - 1];

    if (top) {
      // L'URL non cambia: il router non deve vedere nulla.
      event.stopImmediatePropagation();
      if (landedOn === top.id) {
        // Arrivati sulla voce dell'overlay in cima: con "avanti" non si fa
        // nulla; con "indietro" da una voce consumata sopra (es. Annulla su un
        // overlay annidato) si chiude l'overlay in cima, la cui voce resta.
        if (leftSpent && top.el.backdropDismiss !== false) void top.el.dismiss(undefined, 'backdrop');
        return;
      }
      if (top.el.backdropDismiss === false) {
        pushEntry(top.id);
        return;
      }
      closingByBack.add(top.el);
      void top.el.dismiss(undefined, 'backdrop').then((dismissed) => {
        // Chiusura rifiutata (canDismiss, o overlay ancora in apertura):
        // l'overlay resta, quindi torna anche la sua voce.
        if (!dismissed && closingByBack.delete(top.el)) pushEntry(top.id);
      });
      return;
    }

    if (landedOn !== undefined) {
      // "Avanti" sulla voce di un overlay gia' chiuso (stesso URL).
      event.stopImmediatePropagation();
      currentIsSpent = true;
      return;
    }

    if (leftSpent) {
      // Questo "indietro" ha solo tolto una voce consumata: se ne fa un
      // altro, ed e' quello che arriva al router.
      event.stopImmediatePropagation();
      forwardNextPop = true;
      history.back();
    }
  };

  const doc = win.document;
  for (const prefix of OVERLAY_EVENTS) {
    doc.addEventListener(`${prefix}WillPresent`, onPresent);
    doc.addEventListener(`${prefix}WillDismiss`, onWillDismiss);
  }
  win.addEventListener('popstate', onPopState, true);

  return () => {
    for (const prefix of OVERLAY_EVENTS) {
      doc.removeEventListener(`${prefix}WillPresent`, onPresent);
      doc.removeEventListener(`${prefix}WillDismiss`, onWillDismiss);
    }
    win.removeEventListener('popstate', onPopState, true);
    history.pushState = nativePush;
    history.replaceState = nativeReplace;
  };
}
