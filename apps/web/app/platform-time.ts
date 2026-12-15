const formatDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});
export function platformTime(value: string) {
  return formatDate.format(new Date(value)) + " UTC";
}
