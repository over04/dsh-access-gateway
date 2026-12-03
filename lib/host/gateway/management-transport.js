import { timingSafeEqual } from 'node:crypto';
import { localAuthority } from '../security.js';
import { ownerSettingsPath } from '../../shared/gateway-config.js';
export const gatewayDelegationHeader = 'x-dsh-gateway-delegation';
export const restartEndpoint = '/api/dsh-access-gateway';
export const isGatewayManagement = (path) => path === restartEndpoint || path === ownerSettingsPath;
/** Only the paired-device listener may translate an action onto the local owner transport. */
export function fromPairedListener(req, expected) {
    const received = req.headers[gatewayDelegationHeader];
    if (!localAuthority(req) || !expected || typeof received !== 'string' || received.length !== expected.length)
        return false;
    const left = Buffer.from(received), right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
}
