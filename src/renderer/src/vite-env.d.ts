/// <reference types="vite/client" />
import type { BjjApi } from '../../shared/types'
declare global { interface Window { bjj: BjjApi } }
