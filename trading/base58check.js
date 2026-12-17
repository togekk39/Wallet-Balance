// The registry imports Node's stream-based encoder for HD key export.
import {base58check} from '@scure/base'
import {sha256} from '@noble/hashes/sha256'
export const encode=bytes=>base58check(sha256).encode(bytes)
