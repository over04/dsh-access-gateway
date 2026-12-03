export function data(value) {
    return value !== null && typeof value === 'object' ? value : {};
}
