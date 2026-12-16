/**
 * Schedule Publish Service
 * Builds today's schedule screen (title row + up to 4 rows based on the current London time)
 * and pushes it to the schedule device (SCHEDULE_DEVICE) via the Canvas API.
 */

const scheduleDbService = require('./scheduleDbService');
const quote0CanvasService = require('./quote0CanvasService');

// Choose up to `max` rows: start at the first item that has not finished yet (end > now),
// and if fewer than `max` remain, back-fill with the preceding items so the screen stays full.
function selectRows(items, nowHHMM, max) {
  const sorted = [...items].sort((a, b) => a.time.localeCompare(b.time));
  let start = sorted.findIndex(it => it.time.split('-')[1] > nowHHMM);
  if (start === -1) start = Math.max(0, sorted.length - max); // day is over: show the last rows
  start = Math.max(0, Math.min(start, sorted.length - max));
  return sorted.slice(start, start + max);
}

class SchedulePublishService {
  /**
   * Push today's schedule (Europe/London) to the given devices.
   * @param {Array<string|number>} [devices] - defaults to SCHEDULE_DEVICE
   * @returns {Promise<{header: Object, shown: Array, results: Object}>}
   */
  async publishToday(devices = [quote0CanvasService.scheduleDevice()]) {
    const now = new Date();
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
    const [hh, mm] = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(now).split(':');
    const day = new Date(`${date}T12:00:00Z`)
      .toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase();

    const items = await scheduleDbService.getDay(day);
    const shown = selectRows(items, `${hh}${mm}`, 4);
    const header = { date, time: `${hh}:${mm}`, weekday: day.charAt(0).toUpperCase() + day.slice(1) };

    const results = await quote0CanvasService.postSchedule(header, shown, devices);
    return { header, shown, results };
  }
}

module.exports = new SchedulePublishService();
module.exports.selectRows = selectRows;
