import type { MixoraApi } from '@shared/ipc'

declare global {
  interface Window {
    api: MixoraApi
  }
}
