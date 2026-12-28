///|
/// Compare nearest lookup to an exclusive join on a common clock. The two
/// parsers and writers come directly from the released vision package.
fn join(images_csv : String, depth_csv : String, window : Int64) -> Json raise {
  let images = @vision.parse_image_index_csv(images_csv)
  let depth = @vision.parse_depth_metadata_csv(depth_csv)
  for sample in depth {
    @vision.validate_depth_metadata(sample)
  }
  for i in 1..<depth.length() {
    if depth[i].stamp == depth[i - 1].stamp {
      // synchronize reports selected depth objects, not original indices.
      // Require unique stamps for an unambiguous baseline comparison.
      return { "error": "Duplicate depth stamp in vision baseline" }
    }
  }
  let series = @pair.Series::from_ns(
    images.map(p => p.stamp.to_nanoseconds()),
    depth.map(p => p.stamp.to_nanoseconds()),
  )
  let solution = series.align(window, 0L)
  let baseline = @vision.synchronize(images, [], depth, [], tolerance_ns=window)
  let nearest : Array[Json] = []
  for hit in baseline.matches {
    if hit.depth is Some(d) {
      nearest.push({
        "image": Json(hit.image.path),
        "depth_ns": Json(d.stamp.to_nanoseconds().to_string()),
      })
    }
  }
  let keep_images = []
  let keep_depth = []
  let rows : Array[Json] = []
  for rank, p in solution.pairs {
    let choices = solution.stability.choices[rank]
    if choices == 1 {
      keep_images.push(images[p.a])
      keep_depth.push(depth[p.b])
    }
    // A witness is useful for review, but is not automatically exported.
    rows.push({
      "rank": Json(rank + 1),
      "choices": Json(choices),
      "keep": Json(choices == 1),
      "image_index": Json(p.a),
      "depth_index": Json(p.b),
      "delta_ns": Json(p.residual.to_string()),
    })
  }
  let image_text = @vision.image_index_to_csv(keep_images)
  let depth_text = @vision.depth_metadata_to_csv(keep_depth)
  let check_depth = @vision.parse_depth_metadata_csv(depth_text)
  if @vision.parse_image_index_csv(image_text) != keep_images ||
    check_depth.length() != keep_depth.length() {
    return { "error": "Payload changed during vision CSV round trip" }
  }
  for i, d in keep_depth {
    let e = check_depth[i]
    if e.stamp != d.stamp ||
      e.frame_id != d.frame_id ||
      e.width != d.width ||
      e.height != d.height ||
      e.encoding != d.encoding ||
      e.unit != d.unit ||
      e.min_depth != d.min_depth ||
      e.max_depth != d.max_depth {
      return { "error": "Depth metadata changed during vision CSV round trip" }
    }
  }
  {
    "vision_nearest": Json::array(nearest),
    "vision_distinct_depth": Json(
      depth.length() - baseline.unmatched_depth.length(),
    ),
    "pairscope": Json::array(rows),
    "keep": Json(solution.stability.forced_count),
    "unmatched_images": Json(images.length() - solution.pairs.length()),
    "images_csv": Json(image_text),
    "depth_csv": Json(depth_text),
  }
}

///|
#export_name("run")
pub fn run(images : String, depth : String, tolerance_ns : Int32) -> String {
  let report : Json = join(images, depth, tolerance_ns.to_int64()) catch {
    @pair.Invalid(reason) => { "error": Json(reason) }
    _ => { "error": "Invalid vision CSV, timestamp order or depth metadata" }
  }
  report.stringify()
}
