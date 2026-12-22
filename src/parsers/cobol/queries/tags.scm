(program_id_clause name: (identifier) @name) @definition.module
(section_header name: (identifier) @name) @definition.section
(paragraph name: (paragraph_name) @name) @definition.function
(data_description_entry name: (identifier) @name) @definition.variable
(call_statement [(identifier) (literal)] @name) @reference.call
(perform_statement (identifier) @name) @reference.call
(copy_statement copybook: [(identifier) (literal)] @name) @reference.import
