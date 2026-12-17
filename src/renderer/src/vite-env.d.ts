/// <reference types="vite/client" />
import type { RollaApi } from '../../shared/types'
declare global { interface Window { rolla: RollaApi } }
