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
