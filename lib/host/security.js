function loopback(value) {
    const ip = value?.toLowerCase().replace(/^::ffff:/, '').replace(/^\[|\]$/g, '');
    return ip === '::1' || /^127(?:\.(?:[0-9]{1,3})){3}$/.test(ip ?? '') &&
        ip.split('.').every(part => Number(part) <= 255);
}
export function localAuthority(request) {
    try {
        if (!loopback(request.socket.remoteAddress) || !request.headers.host)
            return false;
        const url = new URL('http://' + request.headers.host);
        return (url.hostname === 'localhost' || loopback(url.hostname)) &&
            url.username === '' && url.password === '' && url.pathname === '/' && !url.search && !url.hash;
    }
    catch {
        return false;
    }
}
export function sameOriginPost(request) {
    return localAuthority(request) && request.headers['sec-fetch-site'] === 'same-origin' && sameWebOriginPost(request);
}
/** A same-origin HTTP LAN POST may lack Fetch Metadata on older browsers. */
export function sameWebOriginPost(request) {
    const site = request.headers['sec-fetch-site'];
    if (request.method !== undefined && request.method !== 'POST' || site !== undefined && site !== 'same-origin' ||
        request.headers['x-dsh-restart-confirm'] !== '1' ||
        typeof request.headers.origin !== 'string')
        return false;
    try {
        const url = new URL(request.headers.origin);
        return ['http:', 'https:'].includes(url.protocol) &&
            url.host === request.headers.host && url.origin === request.headers.origin;
    }
    catch {
        return false;
    }
}
/** Official Desktop's authenticated app bridge strips these two headers. */
export function desktopTransport(request) {
    return localAuthority(request) && request.headers.origin === undefined &&
        request.headers['sec-fetch-site'] === undefined;
}
