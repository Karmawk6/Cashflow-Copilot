import { Building2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

/** Marks where a record came from. Only imported sources render a badge —
 *  Duebird-native ('manual') records show nothing. */
export function SourceBadge({ source }: { source: string | null | undefined }) {
  if (source !== 'quickbooks') return null
  return (
    <Badge variant="outline" className="gap-1 font-normal" title="Imported from QuickBooks — read-only in Duebird">
      <Building2 className="h-3 w-3" />
      QuickBooks
    </Badge>
  )
}
