import VoucherPreviewModal from './VoucherPreviewModal'
import VoucherPrintPanel from './VoucherPrintPanel'

/** Preview + print surfaces kept out of VoucherTab shell for risk-budget size. */
export default function VoucherTabPrintOverlays({
  showVoucherPreview,
  onClosePreview,
  printModel,
}) {
  return (
    <>
      <VoucherPreviewModal
        open={showVoucherPreview}
        onClose={onClosePreview}
        mode="live"
        title={printModel?.printTitle || 'Voucher Preview'}
        printModel={printModel}
        onPrint={() => window.print()}
      />
      <VoucherPrintPanel printModel={printModel} />
    </>
  )
}
