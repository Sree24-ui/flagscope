import flagsmith from '@flagsmith/flagsmith'

export async function boot(userId: string) {
  await flagsmith.init({
    environmentID: 'REPLACED_BY_TEST',
    api: 'http://127.0.0.1:8000/api/v1/',
    identity: userId,
    enableEvents: true,
  })
}

export function checkoutVariant() {
  return flagsmith.getValue('checkout_flow')
}

export async function onPurchase() {
  flagsmith.trackEvent('purchase_complete', { value: 120 })
  await flagsmith.flushEvents()
}
