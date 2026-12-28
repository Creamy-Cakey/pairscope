///|
#export_name("analyze")
pub fn analyze(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  @core.analyze(a, b, unit, tolerance, offset)
}

///|
#export_name("analyze_auto")
pub fn analyze_auto(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  @core.analyze_auto(a, b, unit, tolerance, offset)
}

///|
#export_name("analyze_exact")
pub fn analyze_exact(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  @core.analyze_exact(a, b, unit, tolerance, offset)
}

///|
#export_name("score_events")
pub fn score_events(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
) -> String {
  @core.score_events(a, b, unit, tolerance, offset)
}

///|
#export_name("margins")
pub fn margins(
  a : String,
  b : String,
  unit : String,
  tolerance : String,
  offset : String,
  jitter : String,
  rank : String,
) -> String {
  @core.analyze_margins(a, b, unit, tolerance, offset, jitter, rank)
}
