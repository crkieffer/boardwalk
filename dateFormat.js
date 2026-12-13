const formatter = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

export function formatDisplayDate(value) {
    const date = new Date(0);
    date.setUTCFullYear(value.get_year(), value.get_month() - 1, value.get_day_of_month());
    return formatter.format(date);
}
