import { data } from './protocol.js';
/** The CLI publishes a sticky AppReady signal. A listener attached after
 * startup is called synchronously by onReady(); only a later notification
 * represents the first boot of this DSH process. No elapsed-time check. */
export function onColdBoot(ctx, start) {
    const profile = data(ctx.get?.('profileContext'));
    const ready = data(ctx.get?.('appReady'));
    if (profile.name !== 'web' || !Array.isArray(profile.startedBundles) ||
        !profile.startedBundles.includes('dsh-universal-restart') || typeof ready.onReady !== 'function')
        return () => { };
    let subscribing = true;
    let consumed = false;
    let remove;
    try {
        remove = ready.onReady.call(ready, () => {
            if (consumed)
                return;
            consumed = true;
            if (!subscribing)
                start();
        });
    }
    finally {
        subscribing = false;
    }
    return () => {
        consumed = true;
        if (typeof remove === 'function')
            remove();
    };
}
