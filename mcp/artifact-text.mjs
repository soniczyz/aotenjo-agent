// The game may return an untranslated Unity localization key in any text field.
export function artifactText(...values) {
  for(const value of values) {
    if(typeof value!=='string')continue;
    const text=value.trim();
    if(text&&!/^artifact_[\w.-]+_(?:description|name)(?:_\d+)?$/i.test(text))return text;
  }
  return '';
}
