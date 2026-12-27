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
