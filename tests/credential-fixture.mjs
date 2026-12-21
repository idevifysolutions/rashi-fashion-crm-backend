import { pbkdf2Sync } from 'node:crypto'

export function browserCredential(password, salt) {
  return pbkdf2Sync(password.trim(), salt, 600000, 32, 'sha256').toString('hex')
}
