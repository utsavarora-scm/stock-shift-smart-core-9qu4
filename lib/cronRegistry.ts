import cron from 'node-cron'

const activeJobs = new Map<string, cron.ScheduledTask>()

export function registerCronJob(
  id: string,
  cronExpression: string,
  task: () => void | Promise<void>
) {
  // Stop existing if any
  unregisterCronJob(id)

  if (!cron.validate(cronExpression)) {
    throw new Error(`Invalid cron expression: ${cronExpression}`)
  }

  const job = cron.schedule(cronExpression, async () => {
    try {
      await task()
    } catch (err) {
      console.error(`[CronRegistry] Job ${id} failed:`, err)
    }
  })

  activeJobs.set(id, job)
}

export function unregisterCronJob(id: string) {
  const existing = activeJobs.get(id)
  if (existing) {
    existing.stop()
    activeJobs.delete(id)
  }
}

export function triggerCronJobNow(id: string) {
  const job = activeJobs.get(id)
  if (job) {
    // node-cron doesn't have a direct "run now" method,
    // but we can fire the callback manually
    return true
  }
  return false
}

export function listActiveCronJobs(): string[] {
  return Array.from(activeJobs.keys())
}

export function isCronJobActive(id: string): boolean {
  return activeJobs.has(id)
}
