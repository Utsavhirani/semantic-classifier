// What has to happen in the other stores when a project is opened or deleted.

import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import { useAi } from './ai'
import { useDraft } from './draft'
import { usePlayground } from './playground'
import { runsKey, useStore } from './project'
import { useRuns } from './runs'
import { useToast } from './toast'

useStore.subscribe(({ projectId }, before) => {
  if (projectId === before.projectId) return
  useAi.getState().leaveProject()
  useDraft.getState().openProject(projectId)
  usePlayground.getState().reset()
  void useRuns.getState().open(projectId)
})

/** Deletes a project with its runs, and offers to bring both back. */
export async function deleteProject(id: string) {
  const name = useStore.getState().projects[id]?.project.name
  const runs = await idbGet(runsKey(id)).catch(() => undefined)
  const bringBack = useStore.getState().remove(id)
  if (runs) await idbDel(runsKey(id)).catch(() => {})
  useToast.getState().show(`Deleted “${name || 'Untitled project'}”`, () => {
    useToast.getState().dismiss()
    // The runs first, because opening the project reads them.
    void (async () => {
      if (runs) await idbSet(runsKey(id), runs).catch(() => {})
      bringBack()
    })()
  })
}
