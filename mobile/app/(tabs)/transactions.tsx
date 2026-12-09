import { useLocalSearchParams } from 'expo-router'
import TransactionsScreen from '@/src/components/transactions/TransactionsScreen'

export default function TransactionsTab() {
  const { transactionId, vocNo } = useLocalSearchParams<{
    transactionId?: string
    vocNo?: string
  }>()
  return (
    <TransactionsScreen
      focusTransactionId={String(transactionId || '').trim()}
      focusVocNo={String(vocNo || '').trim()}
    />
  )
}
