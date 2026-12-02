import bcrypt from 'bcryptjs';
export const hashPassword = (pw: string) => bcrypt.hash(pw, 11);
export const verifyPassword = (pw: string, hash: string | null) => (hash ? bcrypt.compare(pw, hash) : Promise.resolve(false));
export const PASSWORD_RULE = 'Use at least 10 characters.';
export const isStrongEnough = (pw: string) => pw.length >= 10;
