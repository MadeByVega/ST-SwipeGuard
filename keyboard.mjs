// Only adjust the chat flex shell while the actual send textarea is focused.
// The host's inline height is restored before every measurement, so host resize
// rules and other extensions remain the source of truth.
export function createKeyboardAvoidance({ win, doc }) {
    const vv = win.visualViewport;
    let enabled = true;
    let owned = null;
    let frame = null;
    let manualNext = false;
    let manualSession = false;
    let lastMeasuredNormal = false;
    let stopped = false;
    let pageHidden = false;
    let observedForm = null;
    let observedInput = null;
    let observedShell = null;
    let lastVisible = false;
    const baselines = new Map();
    let retries = [];

    const input = () => doc.getElementById('send_textarea');
    const shell = () => doc.getElementById('sheld');
    const form = () => doc.getElementById('form_sheld');
    const supported = () => !!vv && Number.isFinite(vv.height) && vv.height > 0 &&
        Number.isFinite(vv.offsetTop) && Number.isFinite(vv.scale);
    const mobile = () => /Android|iPhone|iPad|iPod/i.test(win.navigator?.userAgent || '');
    const visible = el => !!el && el.isConnected && el.getClientRects().length > 0;
    const orientation = () => win.screen?.orientation?.type ||
        ((win.screen?.width || 0) > (win.screen?.height || 0) ? 'landscape' : 'portrait');

    function rememberBaseline() {
        if (!supported() || doc.activeElement === input() || vv.scale < 0.99 || vv.scale > 1.01) return;
        const key = orientation();
        baselines.set(key, Math.max(baselines.get(key) || 0, vv.height));
    }

    function restore() {
        if (!owned) return;
        const { el, value, priority, applied, appliedPriority } = owned;
        // Another actor may have changed the inline property since our write.
        if (el.style.getPropertyValue('height') === applied && el.style.getPropertyPriority('height') === appliedPriority) {
            if (value) el.style.setProperty('height', value, priority);
            else el.style.removeProperty('height');
        }
        owned = null;
    }

    function refreshObserved() {
        const nextForm = form();
        const nextInput = input();
        const nextShell = shell();
        if (nextForm === observedForm && nextInput === observedInput && nextShell === observedShell) return;
        resizeObserver?.disconnect();
        visibilityObserver?.disconnect();
        observedForm = nextForm;
        observedInput = nextInput;
        observedShell = nextShell;
        if (nextForm) resizeObserver?.observe(nextForm);
        if (nextInput) resizeObserver?.observe(nextInput);
        const ancestors = new Set();
        for (const el of [nextForm, nextInput, nextShell]) {
            for (let node = el; node && !ancestors.has(node); node = node.parentElement) ancestors.add(node);
        }
        for (const node of ancestors) visibilityObserver?.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
        lastVisible = visible(nextForm) && visible(nextInput) && visible(nextShell);
    }

    function measure(focusLeaving = false) {
        if (stopped || pageHidden) return;
        restore();
        refreshObserved();
        const target = input();
        const box = shell();
        const bar = form();
        if (!mobile() || !supported() || vv.scale < 0.99 || vv.scale > 1.01 ||
            doc.visibilityState === 'hidden' || !visible(target) || !visible(box) || !visible(bar) ||
            !box.contains(bar) || !bar.contains(target) || (!focusLeaving && doc.activeElement !== target)) return;

        const screenHeight = win.screen?.availHeight || win.screen?.height;
        const baseline = baselines.get(orientation());
        // Compare the same orientation/window first, so split-screen and small
        // keyboards do not depend on the physical screen height. If the page
        // started with its input focused, the screen is a conservative fallback.
        const keyboardLikely = baseline ? baseline - vv.height >= 40 :
            Number.isFinite(screenHeight) && screenHeight > 0 && vv.height < screenHeight * 0.82;
        if (!keyboardLikely) return;
        const bottom = vv.offsetTop + vv.height;
        const barRect = bar.getBoundingClientRect();
        const shellRect = box.getBoundingClientRect();
        const overlap = barRect.bottom - bottom;
        if (!Number.isFinite(overlap)) return;
        lastMeasuredNormal = overlap <= 1;
        if (lastMeasuredNormal) return;
        if (focusLeaving || !(enabled || manualSession)) return;

        const cs = win.getComputedStyle(box);
        const extra = cs.boxSizing === 'border-box' ? 0 :
            ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
                .reduce((n, key) => n + (parseFloat(cs[key]) || 0), 0);
        const height = Math.max(0, shellRect.height - extra - overlap);
        if (!Number.isFinite(height) || height <= 0) return;
        const value = box.style.getPropertyValue('height');
        const priority = box.style.getPropertyPriority('height');
        const applied = `${height}px`;
        box.style.setProperty('height', applied, 'important');
        owned = { el: box, value, priority, applied: box.style.getPropertyValue('height'),
            appliedPriority: box.style.getPropertyPriority('height') };
        // Avoid retaining an ineffective or incomplete change when host layout
        // constraints prevent the entire input bar from becoming visible.
        if (bar.getBoundingClientRect().bottom > bottom + 1) restore();
    }

    function schedule() {
        if (stopped || pageHidden || frame !== null) return;
        frame = win.requestAnimationFrame(() => { frame = null; measure(); });
    }
    function cancelRetries() {
        for (const timer of retries) win.clearTimeout(timer);
        retries = [];
    }
    function scheduleOpening() {
        cancelRetries();
        schedule();
        // Finite, focus-triggered checks cover a keyboard animation or a missing
        // viewport event. There is no background polling.
        for (const delay of [150, 400, 800, 1200]) {
            retries.push(win.setTimeout(() => {
                if (doc.activeElement === input()) schedule();
            }, delay));
        }
    }
    function onFocusIn(event) {
        if (event.target !== input()) { restore(); return; }
        lastMeasuredNormal = false;
        manualSession = manualNext;
        manualNext = false;
        scheduleOpening();
    }
    function onFocusOut(event) {
        if (event.target !== input()) return;
        measure(true);
        restore();
        manualSession = false;
        cancelRetries();
    }
    function onPointerUp(event) {
        if (event.target === input() && doc.activeElement === input()) scheduleOpening();
    }
    function onVisibility() {
        if (doc.visibilityState === 'hidden') { cancelScheduled(); cancelRetries(); manualNext = false; manualSession = false; lastMeasuredNormal = false; restore(); }
        else schedule();
    }
    function cancelScheduled() {
        if (frame !== null) { win.cancelAnimationFrame(frame); frame = null; }
    }
    function onPageHide() { pageHidden = true; cancelScheduled(); cancelRetries(); manualNext = false; manualSession = false; lastMeasuredNormal = false; restore(); }
    function onPageShow() { pageHidden = false; schedule(); }
    function onInput(event) { if (event.target === input()) schedule(); }
    function onViewportChange() { rememberBaseline(); schedule(); }
    const resizeObserver = win.ResizeObserver ? new win.ResizeObserver(schedule) : null;
    const mutationObserver = win.MutationObserver ? new win.MutationObserver(() => {
        if (observedShell !== shell() || observedForm !== form() || observedInput !== input()) {
            restore(); refreshObserved(); schedule();
        }
    }) : null;
    // Watch visibility only on the chat controls and their ancestors, never
    // every changing attribute in the whole page. Our own height writes do not
    // schedule another measurement unless visibility actually changed.
    const visibilityObserver = win.MutationObserver ? new win.MutationObserver(() => {
        const nowVisible = visible(form()) && visible(input()) && visible(shell());
        if (nowVisible === lastVisible) return;
        lastVisible = nowVisible;
        if (!nowVisible) restore();
        else schedule();
    }) : null;
    doc.addEventListener('focusin', onFocusIn, true);
    doc.addEventListener('focusout', onFocusOut, true);
    doc.addEventListener('pointerup', onPointerUp, true);
    doc.addEventListener('input', onInput, true);
    doc.addEventListener('visibilitychange', onVisibility);
    win.addEventListener('resize', onViewportChange);
    win.addEventListener('orientationchange', onViewportChange);
    win.addEventListener('pageshow', onPageShow);
    win.addEventListener('scroll', schedule);
    win.addEventListener('pagehide', onPageHide);
    vv?.addEventListener('resize', onViewportChange);
    vv?.addEventListener('scroll', onViewportChange);
    mutationObserver?.observe(doc.documentElement, { childList: true, subtree: true });
    refreshObserved();
    rememberBaseline();

    return {
        setEnabled(on) { enabled = !!on; if (!enabled) { manualNext = false; manualSession = false; cancelRetries(); restore(); } else schedule(); },
        reset() {
            const normal = lastMeasuredNormal;
            restore();
            // Force native layout to re-evaluate without touching the text,
            // selection, focus, or keyboard. The next focus may correct once.
            const box = shell();
            if (box) void box.offsetHeight;
            if (!supported()) return 'unavailable';
            if (!box) return 'unavailable';
            manualNext = true;
            if (doc.activeElement === input()) { manualSession = true; manualNext = false; scheduleOpening(); }
            lastMeasuredNormal = false;
            return normal ? 'normal' : 'reset';
        },
        destroy() {
            stopped = true;
            cancelScheduled();
            cancelRetries();
            restore();
            resizeObserver?.disconnect(); mutationObserver?.disconnect(); visibilityObserver?.disconnect();
            doc.removeEventListener('focusin', onFocusIn, true);
            doc.removeEventListener('focusout', onFocusOut, true);
            doc.removeEventListener('pointerup', onPointerUp, true);
            doc.removeEventListener('input', onInput, true);
            doc.removeEventListener('visibilitychange', onVisibility);
            win.removeEventListener('resize', onViewportChange);
            win.removeEventListener('orientationchange', onViewportChange);
            win.removeEventListener('pageshow', onPageShow);
            win.removeEventListener('scroll', schedule);
            win.removeEventListener('pagehide', onPageHide);
            vv?.removeEventListener('resize', onViewportChange);
            vv?.removeEventListener('scroll', onViewportChange);
        },
    };
}
