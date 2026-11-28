// The template piece's method: synthetic tool-call timings, their medians with bootstrap intervals, and the figure.
// Run from this folder: dotnet run analysis.cs
// It writes data/tool-calls.csv, figure-tool-calls.svg and figure-tool-calls.dark.svg (the same figure for dark
// paper; the site shows the one that matches the page). The numbers are drawn from a fixed seed; they describe no
// real system.
using System.Globalization;
using System.Text;

var inv = CultureInfo.InvariantCulture;
var rng = new Random(20261128);

// Three kinds of tool call, each a log-normal duration in milliseconds: (name, median, spread).
(string Name, double Median, double Sigma)[] kinds = [("Read a file", 38, 0.35), ("Run a command", 410, 0.6), ("Fetch a page", 950, 0.5)];
const int PerKind = 60;
const int Resamples = 2000;

double Normal() => Math.Sqrt(-2 * Math.Log(1 - rng.NextDouble())) * Math.Cos(2 * Math.PI * rng.NextDouble());
static double Median(double[] xs) { var s = xs.Order().ToArray(); int n = s.Length; return n % 2 == 1 ? s[n / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }

var samples = kinds.Select(k => Enumerable.Range(0, PerKind).Select(_ => k.Median * Math.Exp(k.Sigma * Normal())).ToArray()).ToArray();

var csv = new StringBuilder("kind,call,duration_ms\n");
for (int k = 0; k < kinds.Length; k++)
    for (int i = 0; i < PerKind; i++)
        csv.Append(inv, $"{kinds[k].Name},{i + 1},{samples[k][i]:F1}\n");
Directory.CreateDirectory("data");
File.WriteAllText("data/tool-calls.csv", csv.ToString());

var stats = samples.Select(xs =>
{
    var boots = Enumerable.Range(0, Resamples).Select(_ => Median(Enumerable.Range(0, xs.Length).Select(_ => xs[rng.Next(xs.Length)]).ToArray())).Order().ToArray();
    return (Median: Median(xs), Lo: boots[(int)(0.025 * Resamples)], Hi: boots[(int)(0.975 * Resamples) - 1]);
}).ToArray();

for (int k = 0; k < kinds.Length; k++)
    Console.WriteLine(string.Create(inv, $"{kinds[k].Name}: median {stats[k].Median:F0} ms, 95% interval {stats[k].Lo:F0}-{stats[k].Hi:F0} ms"));

// The figure: one row per kind, every call as a faint dot on a log scale, the median as a mark with its interval.
// Drawn twice, for light and for dark paper.
File.WriteAllText("figure-tool-calls.svg", Figure(new("#fffaf2", "#1d1712", "#65574c", "#e6dccd", "#c9875f", "#a8380a")));
File.WriteAllText("figure-tool-calls.dark.svg", Figure(new("#211b16", "#f6eee5", "#bdae9f", "#3a3027", "#c98a62", "#ff9a5a")));

string Figure(Palette c)
{
    const int W = 720, RowH = 64, Left = 132, Right = 28, Top = 20, AxisH = 46;
    int h = Top + kinds.Length * RowH + AxisH;
    double lo = Math.Log10(10), hi = Math.Log10(5000);
    double X(double ms) => Left + (Math.Log10(Math.Clamp(ms, 10, 5000)) - lo) / (hi - lo) * (W - Left - Right);

    var svg = new StringBuilder();
    svg.Append(inv, $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {W} {h}\" width=\"{W}\" height=\"{h}\" role=\"img\" font-family=\"Helvetica, Arial, sans-serif\">\n");
    svg.Append("<title>Median duration of three kinds of tool call, with 95% bootstrap intervals (synthetic data)</title>\n");
    svg.Append(inv, $"<rect width=\"{W}\" height=\"{h}\" fill=\"{c.Paper}\"/>\n");
    foreach (var t in new[] { 10, 30, 100, 300, 1000, 3000 })
    {
        double x = X(t);
        svg.Append(inv, $"<line x1=\"{x:F1}\" x2=\"{x:F1}\" y1=\"{Top}\" y2=\"{Top + kinds.Length * RowH}\" stroke=\"{c.Grid}\" stroke-width=\"1\"/>\n");
        svg.Append(inv, $"<text x=\"{x:F1}\" y=\"{Top + kinds.Length * RowH + 20}\" font-size=\"12\" fill=\"{c.Muted}\" text-anchor=\"middle\">{(t >= 1000 ? $"{t / 1000} s" : $"{t} ms")}</text>\n");
    }
    svg.Append(inv, $"<text x=\"{(Left + W - Right) / 2}\" y=\"{h - 6}\" font-size=\"12\" fill=\"{c.Muted}\" text-anchor=\"middle\">Duration per call (log scale)</text>\n");
    for (int k = 0; k < kinds.Length; k++)
    {
        double cy = Top + k * RowH + RowH / 2.0;
        svg.Append(inv, $"<text x=\"{Left - 14}\" y=\"{cy + 4:F1}\" font-size=\"13\" fill=\"{c.Ink}\" text-anchor=\"end\">{kinds[k].Name}</text>\n");
        var jitter = new Random(k + 1);
        foreach (var ms in samples[k])
            svg.Append(inv, $"<circle cx=\"{X(ms):F1}\" cy=\"{cy + (jitter.NextDouble() - 0.5) * 22:F1}\" r=\"3\" fill=\"{c.Dot}\" fill-opacity=\"0.45\"/>\n");
        var s = stats[k];
        svg.Append(inv, $"<line x1=\"{X(s.Lo):F1}\" x2=\"{X(s.Hi):F1}\" y1=\"{cy:F1}\" y2=\"{cy:F1}\" stroke=\"{c.Mark}\" stroke-width=\"2\" stroke-linecap=\"round\"/>\n");
        svg.Append(inv, $"<circle cx=\"{X(s.Median):F1}\" cy=\"{cy:F1}\" r=\"5.5\" fill=\"{c.Mark}\" stroke=\"{c.Paper}\" stroke-width=\"2\"/>\n");
        svg.Append(inv, $"<text x=\"{X(s.Hi) + 8:F1}\" y=\"{cy - 8:F1}\" font-size=\"12\" fill=\"{c.Ink}\">{s.Median:F0} ms</text>\n");
    }
    svg.Append("</svg>\n");
    return svg.ToString();
}

record Palette(string Paper, string Ink, string Muted, string Grid, string Dot, string Mark);
