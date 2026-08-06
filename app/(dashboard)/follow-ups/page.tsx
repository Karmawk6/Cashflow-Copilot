import { redirect } from 'next/navigation'

// The follow-up queue now lives in the Inbox (as its "Follow-ups" tab). Keep this
// route as a permanent redirect so old bookmarks and the weekly-digest deep link
// still land in the right place.
export default function FollowUpsPage() {
  redirect('/inbox')
}
