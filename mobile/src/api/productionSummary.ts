import { apiRequest } from '@/src/api/client'

export type ProductionSummaryComparison = {
  metalProcessedDailyAvg?: number
  metalLossDailyAvg?: number
  timeConsumedDailyAvgMinutes?: number
  metalProcessedDeltaPct?: number | null
  metalLossDeltaPct?: number | null
  timeConsumedDeltaPct?: number | null
}

export type ProductionSummary = {
  success?: boolean
  date?: string
  metalProcessedToday?: number
  metalLossBookedToday?: number
  metalLossPctToday?: number | null
  timeConsumedTodayMinutes?: number
  batchesTimedToday?: number
  comparison?: ProductionSummaryComparison
}

export async function fetchProductionSummary(token: string, date?: string) {
  return apiRequest<ProductionSummary>('/api/erp-accounting/reports/production-summary', {
    token,
    params: date ? { date } : undefined,
  })
}
