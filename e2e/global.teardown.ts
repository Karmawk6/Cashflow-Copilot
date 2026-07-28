import { test as teardown } from '@playwright/test'
import { clearE2eAuthFiles, destroyE2eWorkspace, readE2eWorkspace } from './helpers/workspace'

// Deletes the throwaway workspace (org cascades all data, user cascades the
// profile) and removes the on-disk auth artifacts. Best-effort: a missing
// workspace file just means setup never ran.
teardown('cleanup', async () => {
  try {
    const workspace = readE2eWorkspace()
    await destroyE2eWorkspace(workspace)
  } catch {
    // nothing to tear down
  }
  clearE2eAuthFiles()
})
