import type { EvalItem, Path, Project } from '../api/types'
import { samePath } from './tree'

const matches = (item: EvalItem) => (e: { text: string; path: Path }) =>
  e.text === item.text && samePath(e.path, item.gold)

/**
 * Teach the classifier a test message. It is moved, not copied: a message used for both
 * training and testing would make the test score look better than it is.
 */
export function moveToTraining(project: Project, item: EvalItem): Project {
  const index = project.test_set.findIndex(matches(item))
  if (index < 0) return project
  return {
    ...project,
    test_set: project.test_set.filter((_, i) => i !== index),
    examples: [...project.examples, project.test_set[index]],
  }
}

/** Correct the expected label of a tested message, wherever it is stored. */
export function correctLabel(project: Project, item: EvalItem, path: Path): Project {
  for (const list of ['test_set', 'examples'] as const) {
    const index = project[list].findIndex(matches(item))
    if (index >= 0)
      return { ...project, [list]: project[list].map((e, i) => (i === index ? { ...e, path } : e)) }
  }
  return project
}
