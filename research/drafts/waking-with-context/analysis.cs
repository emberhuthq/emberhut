// The source pack for "Waking with context": reads the aggregate tables in data/, prints the totals the pack quotes,
// and draws its two figures. Nothing here is private: the CSVs hold weekly and daily totals from one install.
// Run from this folder: dotnet run analysis.cs
// It writes figure-usage-by-trigger.svg and figure-wakes-by-day.svg.
using System.Globalization;
using System.Text;

var inv = CultureInfo.InvariantCulture;
var rows = File.ReadAllLines("data/wakes-by-trigger.csv").Skip(1)
    .Select(line => line.Split(','))
    .Select(c => (
        Trigger: c[0],
        Wakes: c[1].Length > 0 ? int.Parse(c[1], inv) : (int?)null,
        NoReply: c[2].Length > 0 ? int.Parse(c[2], inv) : (int?)null,
        Share: double.Parse(c[3], inv)))
    .ToList();

int wakes = rows.Sum(r => r.Wakes ?? 0), silent = rows.Sum(r => r.NoReply ?? 0);
Console.WriteLine(string.Create(inv, $"wakes {wakes}, ended with no reply {silent} ({100.0 * silent / wakes:F0}%), shares sum to {rows.Sum(r => r.Share):F1}%"));
var owner = rows.Single(r => r.Trigger.StartsWith("The owner", StringComparison.Ordinal));
Console.WriteLine(string.Create(inv, $"usage not started by the owner: {100 - owner.Share:F1}%"));
foreach (var r in rows.Where(r => r.Wakes is not null))
    Console.WriteLine(string.Create(inv, $"{r.Trigger}: {r.Wakes} wakes, {100.0 * r.NoReply!.Value / r.Wakes!.Value:F0}% silent, {r.Share:F1}% of usage"));

// The figure: one bar per trigger for its share of usage, with the share of its wakes that ended silent beside it.
const int W = 720, RowH = 30, Left = 230, Right = 150, Top = 34, AxisH = 40;
int h = Top + rows.Count * RowH + AxisH;
double max = 30;
double X(double pct) => Left + pct / max * (W - Left - Right);
const string Ink = "#1d1712", Muted = "#65574c", Grid = "#e6dccd", Bar = "#a8380a", Owner = "#c9875f", Paper = "#fffaf2";

var svg = new StringBuilder();
svg.Append(inv, $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {W} {h}\" width=\"{W}\" height=\"{h}\" role=\"img\" font-family=\"Helvetica, Arial, sans-serif\">\n");
svg.Append("<title>Share of the assistant's token usage by what woke it, one week, with the share of each trigger's wakes that ended with no reply</title>\n");
svg.Append(inv, $"<rect width=\"{W}\" height=\"{h}\" fill=\"{Paper}\"/>\n");
svg.Append(inv, $"<text x=\"{W - Right + 14}\" y=\"{Top - 12}\" font-size=\"12\" fill=\"{Muted}\">wakes with no reply</text>\n");
foreach (var t in new[] { 0, 5, 10, 15, 20, 25, 30 })
{
    double x = X(t);
    svg.Append(inv, $"<line x1=\"{x:F1}\" x2=\"{x:F1}\" y1=\"{Top - 4}\" y2=\"{Top + rows.Count * RowH}\" stroke=\"{Grid}\" stroke-width=\"1\"/>\n");
    svg.Append(inv, $"<text x=\"{x:F1}\" y=\"{Top + rows.Count * RowH + 18}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"middle\">{t}%</text>\n");
}
svg.Append(inv, $"<text x=\"{(Left + W - Right) / 2}\" y=\"{h - 4}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"middle\">Share of the week's token usage</text>\n");
for (int i = 0; i < rows.Count; i++)
{
    var r = rows[i];
    double cy = Top + i * RowH + RowH / 2.0;
    svg.Append(inv, $"<text x=\"{Left - 12}\" y=\"{cy + 4:F1}\" font-size=\"13\" fill=\"{Ink}\" text-anchor=\"end\">{r.Trigger.Replace("'", "&#8217;")}</text>\n");
    double x0 = X(0), x1 = Math.Max(X(r.Share), x0 + 2);
    string fill = ReferenceEquals(r.Trigger, owner.Trigger) ? Owner : Bar;
    svg.Append(inv, $"<path d=\"M{x0:F1},{cy - 9:F1} H{x1 - 4:F1} Q{x1:F1},{cy - 9:F1} {x1:F1},{cy - 5:F1} V{cy + 5:F1} Q{x1:F1},{cy + 9:F1} {x1 - 4:F1},{cy + 9:F1} H{x0:F1} Z\" fill=\"{fill}\"/>\n");
    svg.Append(inv, $"<text x=\"{x1 + 6:F1}\" y=\"{cy + 4:F1}\" font-size=\"12\" fill=\"{Ink}\">{r.Share:F1}%</text>\n");
    string quiet = r.Wakes is int n && n > 0 ? $"{100.0 * r.NoReply!.Value / n:F0}%" : "–";
    svg.Append(inv, $"<text x=\"{W - Right + 60}\" y=\"{cy + 4:F1}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"end\">{quiet}</text>\n");
}
svg.Append("</svg>\n");
File.WriteAllText("figure-usage-by-trigger.svg", svg.ToString());

// The second figure: wakes per day, split into those that got a reply and those that ended silent.
var dayLines = File.ReadAllLines("data/wakes-by-day.csv");
var days = dayLines[0].Split(',').Skip(1).ToArray();
int[] Row(string name) => dayLines.Single(l => l.StartsWith(name + ",", StringComparison.Ordinal)).Split(',').Skip(1).Select(v => int.Parse(v, inv)).ToArray();
var all = Row("All wakes");
var quietDays = Row("Ended with no reply");
for (int d = 0; d < days.Length; d++)
    Console.WriteLine(string.Create(inv, $"{days[d]}: {all[d]} wakes, {quietDays[d]} silent ({100.0 * quietDays[d] / all[d]:F0}%)"));

const int DW = 720, DTop = 48, DLeft = 56, DRight = 24, DH = 300, DAxis = 44;
int dh = DTop + DH + DAxis;
double dmax = 600, slot = (DW - DLeft - DRight) / (double)days.Length, bw = Math.Min(24 * 2, slot * 0.55);
double Y(double v) => DTop + DH - v / dmax * DH;
const string Said = "#a8380a", Quiet = "#d9a27e";
var s2 = new StringBuilder();
s2.Append(inv, $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {DW} {dh}\" width=\"{DW}\" height=\"{dh}\" role=\"img\" font-family=\"Helvetica, Arial, sans-serif\">\n");
s2.Append("<title>Wakes per day for one week, split into wakes that got a reply and wakes that ended with no reply</title>\n");
s2.Append(inv, $"<rect width=\"{DW}\" height=\"{dh}\" fill=\"{Paper}\"/>\n");
// Legend, above the plot.
s2.Append(inv, $"<rect x=\"{DLeft}\" y=\"14\" width=\"12\" height=\"12\" rx=\"2\" fill=\"{Said}\"/><text x=\"{DLeft + 18}\" y=\"24\" font-size=\"12\" fill=\"{Ink}\">got a reply</text>\n");
s2.Append(inv, $"<rect x=\"{DLeft + 110}\" y=\"14\" width=\"12\" height=\"12\" rx=\"2\" fill=\"{Quiet}\"/><text x=\"{DLeft + 128}\" y=\"24\" font-size=\"12\" fill=\"{Ink}\">ended with no reply</text>\n");
foreach (var t in new[] { 0, 100, 200, 300, 400, 500, 600 })
{
    s2.Append(inv, $"<line x1=\"{DLeft}\" x2=\"{DW - DRight}\" y1=\"{Y(t):F1}\" y2=\"{Y(t):F1}\" stroke=\"{Grid}\" stroke-width=\"1\"/>\n");
    s2.Append(inv, $"<text x=\"{DLeft - 8}\" y=\"{Y(t) + 4:F1}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"end\">{t}</text>\n");
}
for (int d = 0; d < days.Length; d++)
{
    double cx = DLeft + slot * d + slot / 2, x = cx - bw / 2;
    int said = all[d] - quietDays[d];
    // Replied at the baseline, silent on top, with a 2px paper gap between them; the top end is rounded.
    double y0 = Y(0), y1 = Y(said), y2 = Y(all[d]);
    s2.Append(inv, $"<rect x=\"{x:F1}\" y=\"{y1:F1}\" width=\"{bw:F1}\" height=\"{y0 - y1:F1}\" fill=\"{Said}\"/>\n");
    s2.Append(inv, $"<path d=\"M{x:F1},{y1 - 2:F1} V{y2 + 4:F1} Q{x:F1},{y2:F1} {x + 4:F1},{y2:F1} H{x + bw - 4:F1} Q{x + bw:F1},{y2:F1} {x + bw:F1},{y2 + 4:F1} V{y1 - 2:F1} Z\" fill=\"{Quiet}\"/>\n");
    s2.Append(inv, $"<text x=\"{cx:F1}\" y=\"{y2 - 6:F1}\" font-size=\"12\" fill=\"{Ink}\" text-anchor=\"middle\">{all[d]}</text>\n");
    var date = DateOnly.ParseExact(days[d], "yyyy-MM-dd", inv);
    s2.Append(inv, $"<text x=\"{cx:F1}\" y=\"{DTop + DH + 18}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"middle\">{date.ToString("ddd d MMM", inv)}</text>\n");
}
s2.Append(inv, $"<text x=\"{(DLeft + DW - DRight) / 2}\" y=\"{dh - 4}\" font-size=\"12\" fill=\"{Muted}\" text-anchor=\"middle\">Wakes per day (total above each bar)</text>\n");
s2.Append("</svg>\n");
File.WriteAllText("figure-wakes-by-day.svg", s2.ToString());
