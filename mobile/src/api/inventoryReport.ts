import { apiRequest } from '@/src/api/client'

export type InventoryProduct = {
  _id?: string
  id?: string
  sku?: string
  name?: string
  category?: string
  unit?: string
  quantity?: number
  pcs?: number
  pieces?: number
  weight?: number
  unitCost?: number
}

export type InventoryProductsResponse = {
  success?: boolean
  products?: InventoryProduct[]
  total?: number
  message?: string
}

export async function fetchInventoryProducts(token: string, limit = 500) {
  return apiRequest<InventoryProductsResponse>('/api/erp-accounting/inventory/products', {
    token,
    params: { limit },
  })
}
