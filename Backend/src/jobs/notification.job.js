const { runFollowupJob, runActivityReminders } = require('./followup.job');

const startNotificationJob = () => {
  let running = false;

  const run = async () => {
    if (running) return;

    running = true;
    try {
      await runFollowupJob();
      await runActivityReminders();
    } catch (error) {
      console.error('Notification scheduler error:', error);
    } finally {
      running = false;
    }
  };

  void run();
  return setInterval(() => {
    void run();
  }, 5 * 60 * 1000);
};

module.exports = { startNotificationJob };
