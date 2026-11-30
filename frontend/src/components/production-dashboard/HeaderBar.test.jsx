import React from 'react'
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import HeaderBar from './HeaderBar'

vi.mock('../TopbarMetalTickers', () => ({
  default: () => <div data-testid="topbar-metal-tickers">Gold · Silver · Platinum</div>,
}))

describe('HeaderBar', () => {
  test('omits Vault connected and MG Floor status chips and renders live metal tickers', () => {
    render(
      <HeaderBar
        header={{}}
        hasLiveProduction
        vaultConnected
        productionStatus={{ label: 'MG Floor: no batches today', tone: 'muted' }}
        onRefresh={() => {}}
      />,
    )
    expect(screen.queryByText(/Vault connected/i)).toBeNull()
    expect(screen.queryByText(/MG Floor: no batches today/i)).toBeNull()
    expect(screen.getByTestId('topbar-metal-tickers')).toBeTruthy()
  })
})
